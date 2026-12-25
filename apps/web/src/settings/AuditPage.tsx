import type { AuditLogEntry, Page } from '@crewledger/contracts';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../shared/api';
import { DataTable, Pager, type Column } from '../shared/DataTable';
import { dayAfter, isWholeDay, startOfDay } from '../shared/dates';
import { useFilters } from '../shared/filters';
import { Form, SearchField, SelectField, textOf } from '../shared/form';
import { useMe } from '../shared/me';
import { Moment } from '../shared/Moment';
import { Button, EmptyState, ErrorMessage, Loading, PageHeader } from '../shared/ui';
import { actionLabels, describeActor, describeDetails, employeeOf } from './audit-labels';

const noFilters = { action: '', first: '', last: '', actorId: '' };

/** Who did what. The API has moments, and this page has days by the clock of the company. */
export function AuditPage() {
  const timeZone = useMe().company?.timeZone ?? 'UTC';
  const { filters, setFilters, cursor } = useFilters(noFilters);
  const { first, last, ...others } = filters;
  const isBackwards = isWholeDay(first) && isWholeDay(last) && last < first;
  const from = isWholeDay(first) ? startOfDay(first, timeZone) : undefined;
  const to = isWholeDay(last) ? startOfDay(dayAfter(last), timeZone) : undefined;
  const entries = useQuery({
    queryKey: ['audit', others, from, to, cursor],
    queryFn: ({ signal }) =>
      api<Page<AuditLogEntry>>('/api/app/audit', {
        query: { ...others, from, to, cursor },
        signal,
      }),
    placeholderData: keepPreviousData,
    enabled: !isBackwards,
  });
  const items = isBackwards ? [] : (entries.data?.items ?? []);
  const apply = (form: FormData) =>
    setFilters({
      action: textOf(form, 'action'),
      first: textOf(form, 'first'),
      last: textOf(form, 'last'),
    });

  const columns: Column<AuditLogEntry>[] = [
    { header: 'When', render: ({ at }) => <Moment at={at} /> },
    {
      header: 'What',
      render: (entry) => (
        <>
          {actionLabels[entry.action] ?? entry.action}
          {describeDetails(entry.details).map((line) => (
            <span key={line} className="cell-note">
              {line}
            </span>
          ))}
          <details className="raw">
            <summary>As it was recorded</summary>
            <pre>{JSON.stringify({ target: entry.target, details: entry.details }, null, 2)}</pre>
          </details>
        </>
      ),
    },
    {
      header: 'Who did it',
      render: ({ actor }) =>
        actor.id && !filters.actorId ? (
          <Button
            variant="quiet"
            aria-label={`Only show what ${describeActor(actor)} did`}
            onClick={() => setFilters({ actorId: actor.id! })}
          >
            {describeActor(actor)}
          </Button>
        ) : (
          describeActor(actor)
        ),
    },
    {
      header: 'About',
      render: (entry) => {
        const employeeId = employeeOf(entry);
        return employeeId && <Link to={`/people/${employeeId}`}>Open the profile</Link>;
      },
    },
  ];

  return (
    <>
      <PageHeader
        title="Audit log"
        lead="Who changed what, and who opened a document that is not for everybody."
      />
      <Form className="filters" role="search" onSubmit={apply}>
        <SelectField
          label="What happened"
          name="action"
          value={filters.action}
          onChange={(event) => apply(new FormData(event.target.form!))}
        >
          <option value="">Everything</option>
          {/* A link can have one that is newer than this page. */}
          {filters.action && !(filters.action in actionLabels) && (
            <option value={filters.action}>{filters.action}</option>
          )}
          {Object.entries(actionLabels).map(([action, label]) => (
            <option key={action} value={action}>
              {label}
            </option>
          ))}
        </SelectField>
        <SearchField type="date" label="First day" name="first" value={first} />
        <SearchField
          type="date"
          label="Last day"
          name="last"
          value={last}
          error={isBackwards ? 'Choose the first day or a later one' : undefined}
        />
        <Button type="submit">Search</Button>
      </Form>
      {filters.actorId && (
        <p className="active-filter">
          Only what {items[0] ? describeActor(items[0].actor) : 'one person'} did.
          <Button variant="secondary" onClick={() => setFilters({ actorId: '' })}>
            Show everyone
          </Button>
        </p>
      )}
      {entries.isPending && !isBackwards && <Loading />}
      {entries.isError && (
        <ErrorMessage error={entries.error} retry={() => void entries.refetch()} />
      )}
      {entries.data && items.length === 0 && (
        <EmptyState title="Nothing matches">
          <p>Try other days, or fewer filters.</p>
        </EmptyState>
      )}
      {items.length > 0 && (
        <DataTable label="Audit log" columns={columns} rows={items} rowKey={({ id }) => id} />
      )}
      <Pager
        label="Pages of the audit log"
        nextCursor={isBackwards ? null : (entries.data?.nextCursor ?? null)}
      />
    </>
  );
}
