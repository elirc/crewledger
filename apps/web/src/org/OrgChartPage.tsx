import type { OrgChartEntry, OrgChartLevel } from '@crewledger/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../shared/api';
import { Button, EmptyState, ErrorMessage, Loading, PageHeader } from '../shared/ui';

export function OrgChartPage() {
  return (
    <>
      <PageHeader title="Org chart" lead="Who reports to whom today." />
      <Level />
    </>
  );
}

function Level({ manager }: { manager?: OrgChartEntry }) {
  const level = useQuery({
    queryKey: ['org', 'chart', manager?.id ?? 'top'],
    queryFn: ({ signal }) =>
      api<OrgChartLevel>('/api/app/org/chart', { query: { managerId: manager?.id }, signal }),
  });
  if (level.isPending) return <Loading />;
  if (level.isError) {
    return <ErrorMessage error={level.error} retry={() => void level.refetch()} />;
  }
  if (level.data.items.length === 0) {
    return manager ? (
      <p className="muted">Nobody reports to {manager.name} today.</p>
    ) : (
      <EmptyState title="Nobody works here yet" />
    );
  }
  return (
    <ul
      className="org-level"
      aria-label={manager ? `Reports of ${manager.name}` : 'Top of the company'}
    >
      {level.data.items.map((person) => (
        <Person key={person.id} person={person} />
      ))}
    </ul>
  );
}

function Person({ person }: { person: OrgChartEntry }) {
  const [open, setOpen] = useState(false);
  const count = `${person.directReports} ${person.directReports === 1 ? 'report' : 'reports'}`;
  const action = `${open ? 'Hide' : 'Show'} ${count}`;
  return (
    <li>
      <div className="org-person">
        <div>
          <Link to={`/people/${person.id}`}>{person.name}</Link>
          <div className="muted">
            {[person.positionTitle, person.departmentName].filter(Boolean).join(', ')}
          </div>
        </div>
        {person.directReports > 0 && (
          <Button
            variant="secondary"
            aria-expanded={open}
            aria-label={`${action} of ${person.name}`}
            onClick={() => setOpen(!open)}
          >
            {action}
          </Button>
        )}
      </div>
      {open && <Level manager={person} />}
    </li>
  );
}
