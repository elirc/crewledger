import type { DocumentKind, EmployeeDocument } from '@crewledger/contracts';
import { useQuery } from '@tanstack/react-query';
import { usePerson } from '../people/ProfileLayout';
import { DataTable, type Column } from '../shared/DataTable';
import { Moment } from '../shared/Moment';
import { formatSize } from '../shared/size';
import { Badge, EmptyState, ErrorMessage, Loading } from '../shared/ui';
import { documentsQuery } from './queries';

const kindLabels: Record<DocumentKind, string> = {
  contract: 'Contract',
  id_check: 'Copy of an ID',
  certificate: 'Certificate',
  other: 'Something else',
};

const columns: Column<EmployeeDocument>[] = [
  {
    header: 'Name',
    render: ({ id, fileName }) => (
      // The API sends it as an attachment. `download` keeps the page when it refuses.
      <a href={`/api/app/documents/${id}/download`} download>
        {fileName}
      </a>
    ),
  },
  {
    header: 'Kind',
    render: ({ kind, aboutPay }) => (
      <span className="badges">
        {kindLabels[kind]}
        {aboutPay && <Badge>About pay</Badge>}
      </span>
    ),
  },
  { header: 'Size', align: 'end', render: ({ sizeBytes }) => formatSize(sizeBytes) },
  { header: 'Added', render: ({ uploadedAt }) => <Moment at={uploadedAt} /> },
  { header: 'By', render: ({ uploadedBy }) => uploadedBy.name },
];

/** The papers of one person, as a tab of their profile. */
export function DocumentsPage() {
  const person = usePerson();
  const documents = useQuery(documentsQuery(person.id));
  const { items, canUpload, canUploadAboutPay } = documents.data ?? {};
  // The API leaves them out without a word, and only this difference gives it away.
  const hidesPay = canUpload && !canUploadAboutPay;
  return (
    <section aria-labelledby="documents-heading">
      <div className="section-header">
        <h2 id="documents-heading">Documents</h2>
      </div>
      {!person.isSelf && items && (
        <p>
          {hidesPay
            ? `You cannot see what ${person.firstName} earns, so documents about pay are not in this list. When you open a copy of an ID, that is in the audit log.`
            : 'When you open a copy of an ID or a document about pay, that is in the audit log.'}
        </p>
      )}
      {documents.isPending && <Loading />}
      {documents.isError && (
        <ErrorMessage error={documents.error} retry={() => void documents.refetch()} />
      )}
      {items?.length === 0 && (
        <EmptyState title={hidesPay ? 'No other documents yet' : 'No documents yet'}>
          {person.isSelf && <p>Contracts and certificates show up here once HR has added them.</p>}
        </EmptyState>
      )}
      {items && items.length > 0 && (
        <DataTable label="Documents" columns={columns} rows={items} rowKey={({ id }) => id} />
      )}
    </section>
  );
}
