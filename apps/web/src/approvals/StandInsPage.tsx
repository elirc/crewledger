import type {
  ApprovalDelegationDetails,
  ApprovalSubjectType,
  CreateApprovalDelegation,
  Me,
} from '@crewledger/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../shared/api';
import { DataTable, type Column } from '../shared/DataTable';
import { dayAfter, formatDay, isWholeDay, lastDay } from '../shared/dates';
import { Field, invalid, SelectField, textOf } from '../shared/form';
import { FormDialog } from '../shared/FormDialog';
import { useMe } from '../shared/me';
import { PersonField } from '../shared/PersonField';
import { Button, ErrorMessage, Loading } from '../shared/ui';
import { subjectLabels } from './labels';
import { delegationsQuery } from './queries';

type Delegation = ApprovalDelegationDetails;

/** What can wait for someone with these roles. A payroll run only ever waits for payroll. */
const kindsFor = (roles: Me['roles']) =>
  (Object.keys(subjectLabels) as ApprovalSubjectType[]).filter(
    (kind) => kind !== 'payroll_run' || isPayroll(roles),
  );
const isPayroll = (roles: Me['roles']) => roles.includes('payroll_admin');

const days: Column<Delegation>[] = [
  { header: 'First day', render: ({ from }) => formatDay(from) },
  { header: 'Last day', render: ({ to }) => formatDay(lastDay(to)) },
  {
    header: 'For',
    render: ({ subjectType }) => (subjectType ? subjectLabels[subjectType] : 'Everything'),
  },
];

/** Who decides for me while I am away, and for whom I do. */
export function StandInsPage() {
  const me = useMe();
  const delegations = useQuery(delegationsQuery);
  const [open, setOpen] = useState<'add' | { end: Delegation } | null>(null);
  if (delegations.isPending) return <Loading />;
  if (!delegations.data) {
    return <ErrorMessage error={delegations.error} retry={() => void delegations.refetch()} />;
  }

  const given = delegations.data.items.filter(({ delegator }) => delegator.id === me.user.id);
  const received = delegations.data.items.filter(({ delegator }) => delegator.id !== me.user.id);
  const close = () => setOpen(null);
  return (
    <>
      <section className="section" aria-labelledby="given-heading">
        <div className="section-header">
          <h2 id="given-heading">Who decides for you</h2>
          <Button onClick={() => setOpen('add')}>Add a stand-in</Button>
        </div>
        <p>
          While you are away, a colleague can decide on what waits for you, but not on their own
          requests. You can still decide yourself.
          {isPayroll(me.roles) &&
            ' For a payroll run it has to be another payroll admin, and not the one who started it.'}
        </p>
        {given.length === 0 ? (
          <p className="muted">Nobody at the moment.</p>
        ) : (
          <DataTable
            label="Who decides for you"
            rows={given}
            rowKey={({ id }) => id}
            columns={[
              { header: 'Name', render: ({ delegate }) => delegate.name },
              ...days,
              {
                header: 'End',
                isAction: true,
                render: (delegation) => (
                  <Button
                    variant="secondary"
                    aria-label={`End it for ${delegation.delegate.name}, from ${formatDay(delegation.from)}`}
                    onClick={() => setOpen({ end: delegation })}
                  >
                    End it
                  </Button>
                ),
              },
            ]}
          />
        )}
      </section>
      <section className="section" aria-labelledby="received-heading">
        <h2 id="received-heading">Whom you decide for</h2>
        {received.length === 0 ? (
          <p className="muted">Nobody at the moment.</p>
        ) : (
          <DataTable
            label="Whom you decide for"
            rows={received}
            rowKey={({ id }) => id}
            columns={[{ header: 'Name', render: ({ delegator }) => delegator.name }, ...days]}
          />
        )}
      </section>
      {open === 'add' && <AddDialog onClose={close} />}
      {open !== null && open !== 'add' && <EndDialog delegation={open.end} onClose={close} />}
    </>
  );
}

function AddDialog({ onClose }: { onClose: () => void }) {
  const me = useMe();
  const queryClient = useQueryClient();
  const today = me.today ?? '';
  const kinds = kindsFor(me.roles);
  const [from, setFrom] = useState(today);
  return (
    <FormDialog
      title="Add a stand-in"
      action="Add"
      onClose={onClose}
      save={async (form) => {
        const body = delegationFrom(form, kinds);
        await api('/api/app/approval-delegations', { method: 'POST', body });
        await queryClient.invalidateQueries({ queryKey: delegationsQuery.queryKey });
      }}
    >
      <PersonField
        legend="Colleague"
        name="employeeId"
        hint="They see what you would see, such as the amounts in a change of pay."
        without={me.employeeId}
      />
      <div className="field-row">
        <Field
          label="First day"
          name="from"
          type="date"
          min={today}
          value={from}
          onChange={(event) => setFrom(event.target.value)}
        />
        <Field label="Last day" name="to" type="date" min={from} />
      </div>
      <SelectField label="For" name="subjectType">
        <option value="">Everything</option>
        {kinds.map((kind) => (
          <option key={kind} value={kind}>
            {subjectLabels[kind]}
          </option>
        ))}
      </SelectField>
    </FormDialog>
  );
}

function delegationFrom(form: FormData, kinds: ApprovalSubjectType[]): CreateApprovalDelegation {
  const employeeId = textOf(form, 'employeeId');
  const from = textOf(form, 'from');
  const last = textOf(form, 'to');
  const wrong: Record<string, string> = {};
  if (!employeeId) wrong.employeeId = 'Choose a colleague';
  if (!isWholeDay(from)) wrong.from = 'Choose the first day';
  if (!isWholeDay(last)) wrong.to = 'Choose the last day';
  // The API would say this about the day after, which is not the one on the page.
  else if (last < from) wrong.to = 'Choose the first day or a later one';
  if (Object.keys(wrong).length > 0) throw invalid(wrong);
  const chosen = textOf(form, 'subjectType');
  const subjectType = kinds.find((kind) => kind === chosen) ?? null;
  return { employeeId, from, to: dayAfter(last), subjectType };
}

function EndDialog({ delegation, onClose }: { delegation: Delegation; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { id, delegate } = delegation;
  return (
    <FormDialog
      title={`End it for ${delegate.name}`}
      action="End it"
      danger
      onClose={onClose}
      save={async () => {
        await api(`/api/app/approval-delegations/${id}`, { method: 'DELETE' });
        await queryClient.invalidateQueries({ queryKey: delegationsQuery.queryKey });
      }}
    >
      <p>
        {delegate.name} can then not decide for you any more, from now on. What they have decided
        already stays decided.
      </p>
    </FormDialog>
  );
}
