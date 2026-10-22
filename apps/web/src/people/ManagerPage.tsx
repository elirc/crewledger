import type { ManagerChange } from '@crewledger/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../shared/api';
import { DataTable } from '../shared/DataTable';
import { textOf } from '../shared/form';
import { FormDialog } from '../shared/FormDialog';
import { useMe } from '../shared/me';
import { PersonField } from '../shared/PersonField';
import { Button, EmptyState, ErrorMessage, Loading } from '../shared/ui';
import { ChangedDays, changedDays, useFirstDay, useMayChange, withDates } from './dated';
import { usePerson } from './ProfileLayout';
import { historyQuery, useReloadPeople, type Entry } from './queries';

type ManagerEntry = Entry<'manager'>;

const NOBODY = 'Reports to nobody';

export function ManagerPage() {
  const person = usePerson();
  const today = useMe().today ?? '';
  const mayChange = useMayChange(person);
  const managers = useQuery(historyQuery(person.id, 'manager'));
  const [changing, setChanging] = useState(false);
  return (
    <section aria-labelledby="manager-heading">
      <div className="section-header">
        <h2 id="manager-heading">Managers over time</h2>
        {mayChange && managers.data && (
          <Button onClick={() => setChanging(true)}>Change manager</Button>
        )}
      </div>
      {managers.isPending && <Loading />}
      {managers.isError && (
        <ErrorMessage error={managers.error} retry={() => void managers.refetch()} />
      )}
      {managers.data?.items.length === 0 && (
        <EmptyState title={`${person.firstName} has not reported to anybody`} />
      )}
      {managers.data && managers.data.items.length > 0 && (
        <DataTable
          label="Managers over time"
          rows={managers.data.items}
          rowKey={(entry) => entry.effectiveFrom}
          columns={withDates<ManagerEntry>(today, [
            {
              header: 'Manager',
              render: ({ manager }) => <Link to={`/people/${manager.id}`}>{manager.name}</Link>,
            },
          ])}
        />
      )}
      {changing && managers.data && (
        <ChangeDialog managers={managers.data.items} onClose={() => setChanging(false)} />
      )}
    </section>
  );
}

function ChangeDialog({ managers, onClose }: { managers: ManagerEntry[]; onClose: () => void }) {
  const person = usePerson();
  const reload = useReloadPeople();
  const first = useFirstDay(person);
  const start = managers.find(
    ({ effectiveFrom, effectiveTo }) =>
      effectiveFrom <= first.day && (effectiveTo === null || effectiveTo > first.day),
  );
  return (
    <FormDialog
      title={`Change the manager of ${person.firstName} ${person.lastName}`}
      action="Change"
      onClose={onClose}
      save={async (form) => {
        const body: ManagerChange = {
          ...changedDays(form),
          managerId: textOf(form, 'managerId') || null,
        };
        await api(`/api/app/employees/${person.id}/manager-changes`, { method: 'POST', body });
        await reload();
      }}
    >
      <ChangedDays
        person={person}
        first={first}
        entries={managers}
        describe={(entry) => entry.manager.name}
      />
      <PersonField
        // Starts again with the manager on the first day, when that is another one.
        key={start?.effectiveFrom ?? NOBODY}
        legend="New manager"
        name="managerId"
        nobody={NOBODY}
        defaultValue={start?.manager ?? { id: '', name: NOBODY }}
        without={person.id}
      />
    </FormDialog>
  );
}
