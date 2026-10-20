import type { EmployeePage, EmployeeSummary } from '@crewledger/contracts';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { departmentsQuery, indented, outline } from '../org/departments';
import { api } from '../shared/api';
import { DataTable, Pager, type Column } from '../shared/DataTable';
import { useFilters } from '../shared/filters';
import { Form, SearchField, SelectField, textOf } from '../shared/form';
import { can, useMe } from '../shared/me';
import { Button, EmailAddress, EmptyState, ErrorMessage, Loading, PageHeader } from '../shared/ui';
import { StatusBadge, statusLabels } from './status';

/** An empty status is everyone, also people who left. */
const noFilters = { q: '', departmentId: '', status: 'active' };

const columns: Column<EmployeeSummary>[] = [
  {
    header: 'Name',
    render: (person) => (
      <Link to={`/people/${person.id}`}>
        {person.firstName} {person.lastName}
      </Link>
    ),
  },
  { header: 'Position', render: (person) => person.positionTitle },
  { header: 'Department', render: (person) => person.departmentName },
  {
    header: 'Work email',
    render: (person) => (
      <a href={`mailto:${person.workEmail}`}>
        <EmailAddress>{person.workEmail}</EmailAddress>
      </a>
    ),
  },
  { header: 'Status', render: (person) => <StatusBadge status={person.status} /> },
];

export function DirectoryPage() {
  const me = useMe();
  const { filters, setFilters, cursor } = useFilters(noFilters);
  const people = useQuery({
    queryKey: ['employees', 'list', filters, cursor],
    queryFn: ({ signal }) =>
      api<EmployeePage>('/api/app/employees', { query: { ...filters, cursor }, signal }),
    // The old list stays until the new one is there, so the page does not jump.
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <PageHeader title="People">
        {can(me, 'employee.hire') && (
          <Link className="button button--primary" to="/people/new">
            Hire someone
          </Link>
        )}
      </PageHeader>
      <Filters value={filters} onChange={setFilters} />
      {people.isPending && <Loading />}
      {people.isError && <ErrorMessage error={people.error} retry={() => void people.refetch()} />}
      {people.data?.items.length === 0 && (
        <EmptyState title="Nobody matches">
          <p>Try fewer filters, or part of a name.</p>
        </EmptyState>
      )}
      {people.data && people.data.items.length > 0 && (
        <DataTable
          label="People"
          columns={columns}
          rows={people.data.items}
          rowKey={(person) => person.id}
        />
      )}
      <Pager label="Pages of people" nextCursor={people.data?.nextCursor ?? null} />
    </>
  );
}

function Filters({
  value,
  onChange,
}: {
  value: typeof noFilters;
  onChange: (value: typeof noFilters) => void;
}) {
  const departments = useQuery(departmentsQuery);
  const options = outline(departments.data?.items ?? []);
  // It may have been archived after someone shared the link. Without an option of its own the
  // field would say "All departments", and the next search would drop the filter.
  const isListed = options.some(({ department }) => department.id === value.departmentId);
  // All of them, so that a name that someone typed is not lost when they choose a department.
  const apply = (form: FormData) =>
    onChange({
      q: textOf(form, 'q').trim(),
      departmentId: textOf(form, 'departmentId'),
      status: textOf(form, 'status'),
    });
  return (
    <Form className="filters" role="search" onSubmit={apply}>
      <SearchField label="Name, number or email" name="q" value={value.q} />
      <SelectField
        label="Department"
        name="departmentId"
        value={value.departmentId}
        onChange={(event) => apply(new FormData(event.target.form!))}
        error={
          departments.isError
            ? 'The departments did not load, so you cannot filter by them.'
            : undefined
        }
      >
        <option value="">All departments</option>
        {value.departmentId && !isListed && (
          <option value={value.departmentId}>
            {departments.isPending ? 'Loading…' : 'Another department'}
          </option>
        )}
        {options.map(({ department, depth }) => (
          <option key={department.id} value={department.id}>
            {indented(department.name, depth)}
          </option>
        ))}
      </SelectField>
      <SelectField
        label="Status"
        name="status"
        value={value.status}
        onChange={(event) => apply(new FormData(event.target.form!))}
      >
        <option value="">Everyone</option>
        {Object.entries(statusLabels).map(([status, label]) => (
          <option key={status} value={status}>
            {label}
          </option>
        ))}
      </SelectField>
      <Button type="submit">Search</Button>
    </Form>
  );
}
