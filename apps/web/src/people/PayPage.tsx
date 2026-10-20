import { useQuery } from '@tanstack/react-query';
import { DataTable } from '../shared/DataTable';
import { useMe } from '../shared/me';
import { EmptyState, ErrorMessage, Loading } from '../shared/ui';
import { withDates } from './dated';
import { describePay } from './labels';
import { usePerson } from './ProfileLayout';
import { historyQuery, type Entry } from './queries';

/** Only to read. Changing pay takes an approval, and there is no page for that yet. */
export function PayPage() {
  const person = usePerson();
  const today = useMe().today ?? '';
  const pay = useQuery(historyQuery(person.id, 'compensation'));
  return (
    <section aria-labelledby="pay-heading">
      <div className="section-header">
        <h2 id="pay-heading">Pay history</h2>
      </div>
      {pay.isPending && <Loading />}
      {pay.isError && <ErrorMessage error={pay.error} retry={() => void pay.refetch()} />}
      {pay.data?.items.length === 0 && <EmptyState title="No pay has been recorded" />}
      {pay.data && pay.data.items.length > 0 && (
        <DataTable
          label="Pay history"
          rows={pay.data.items}
          rowKey={(entry) => entry.effectiveFrom}
          columns={withDates<Entry<'compensation'>>(today, [
            { header: 'Pay', align: 'end', render: describePay },
            {
              header: 'Overtime',
              render: (entry) => (entry.overtimeEligible ? 'Paid' : 'Not paid'),
            },
          ])}
        />
      )}
    </section>
  );
}
