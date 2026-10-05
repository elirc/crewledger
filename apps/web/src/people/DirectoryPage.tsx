import type { DepartmentNode, DepartmentTree, EmployeePage } from '@crewledger/contracts';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../shared/api';
import { Field } from '../shared/form';
import { Button, EmptyState, ErrorMessage, Loading } from '../shared/ui';
import { statusLabels } from './status';

const noFilters = { q: '', departmentId: '', status: 'active' };

export function DirectoryPage() {
  const [filters, setFilters] = useState(noFilters);
  const people = useInfiniteQuery({
    queryKey: ['employees', filters],
    queryFn: ({ pageParam, signal }) =>
      api<EmployeePage>('/api/app/employees', { query: { ...filters, cursor: pageParam }, signal }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const items = people.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <>
      <h1>People</h1>
      <Filters value={filters} onChange={setFilters} />
      {people.isPending && <Loading />}
      {people.isError && <ErrorMessage error={people.error} retry={() => void people.refetch()} />}
      {people.isSuccess && items.length === 0 && (
        <EmptyState title="Nobody matches">
          <p>Try fewer filters, or part of a name.</p>
        </EmptyState>
      )}
      {items.length > 0 && (
        <ul className="people" aria-label="People">
          {items.map((person) => (
            <li key={person.id} className="people__row">
              <div>
                <Link to={`/people/${person.id}`}>
                  {person.firstName} {person.lastName}
                </Link>
                <div className="muted">
                  {[person.positionTitle, person.departmentName].filter(Boolean).join(', ')}
                </div>
              </div>
              <div className="muted">
                {person.status === 'active' ? person.workEmail : statusLabels[person.status]}
              </div>
            </li>
          ))}
        </ul>
      )}
      {people.hasNextPage && (
        <Button
          variant="secondary"
          busy={people.isFetchingNextPage}
          onClick={() => void people.fetchNextPage()}
        >
          Show more
        </Button>
      )}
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
  const id = useId();
  const [q, setQ] = useState(value.q);
  const departments = useQuery({
    queryKey: ['org', 'departments'],
    queryFn: ({ signal }) => api<DepartmentTree>('/api/app/org/departments', { signal }),
  });
  return (
    <form
      className="filters"
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        onChange({ ...value, q });
      }}
    >
      <Field
        label="Name, number or email"
        type="search"
        maxLength={100}
        value={q}
        onChange={(event) => setQ(event.target.value)}
      />
      <div className="field">
        <label htmlFor={`${id}-department`}>Department</label>
        <select
          id={`${id}-department`}
          value={value.departmentId}
          onChange={(event) => onChange({ ...value, q, departmentId: event.target.value })}
        >
          <option value="">All departments</option>
          {outline(departments.data?.items ?? []).map(({ id: departmentId, label }) => (
            <option key={departmentId} value={departmentId}>
              {label}
            </option>
          ))}
        </select>
        {departments.isError && (
          <p className="field__error">
            The departments did not load, so you cannot filter by them.
          </p>
        )}
      </div>
      <div className="field">
        <label htmlFor={`${id}-status`}>Status</label>
        <select
          id={`${id}-status`}
          value={value.status}
          onChange={(event) => onChange({ ...value, q, status: event.target.value })}
        >
          <option value="">Everyone</option>
          {Object.entries(statusLabels).map(([status, label]) => (
            <option key={status} value={status}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <Button type="submit">Search</Button>
    </form>
  );
}

function outline(nodes: DepartmentNode[], depth = 0): { id: string; label: string }[] {
  return nodes.flatMap((node) => [
    { id: node.id, label: `${'\u2003'.repeat(depth)}${node.name}` },
    ...outline(node.children, depth + 1),
  ]);
}
