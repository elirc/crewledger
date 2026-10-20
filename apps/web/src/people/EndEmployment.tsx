import type { EmployeeProfile, EndReason, Termination } from '@crewledger/contracts';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, ApiError } from '../shared/api';
import { dayAfter, formatDay, isWholeDay, lastDay } from '../shared/dates';
import { Field, SelectField, textOf } from '../shared/form';
import { FormDialog } from '../shared/FormDialog';
import { useMe } from '../shared/me';
import { Button } from '../shared/ui';
import { endReasonLabels } from './labels';
import { useReloadPeople } from './queries';

/** Records someone's last day, or takes it back while it is not over. */
export function EndEmployment({ person }: { person: EmployeeProfile }) {
  const today = useMe().today ?? '';
  // Remembers the day, because the profile has another one before the dialog is closed.
  const [open, setOpen] = useState<'end' | { takeBack: string } | null>(null);
  const close = () => setOpen(null);
  const { endDate = null, endReason } = person.private ?? {};
  // The API leaves the reason out for everyone who may not record it.
  const mayRecord = endReason !== undefined;
  return (
    <>
      {mayRecord && endDate === null && (
        <Button variant="secondary" onClick={() => setOpen('end')}>
          End employment
        </Button>
      )}
      {/* Once it is over, the account has been closed and there is no way back. */}
      {mayRecord && endDate !== null && endDate > today && (
        <Button variant="secondary" onClick={() => setOpen({ takeBack: endDate })}>
          Take back the last day
        </Button>
      )}
      {open === 'end' && <EndDialog person={person} onClose={close} />}
      {open !== null && open !== 'end' && (
        <TakeBackDialog person={person} endDate={open.takeBack} onClose={close} />
      )}
    </>
  );
}

interface DialogProps {
  person: EmployeeProfile;
  onClose: () => void;
}

function EndDialog({ person, onClose }: DialogProps) {
  const today = useMe().today ?? '';
  const reload = useReloadPeople();
  const [last, setLast] = useState('');
  const [team, setTeam] = useState<{ id: string; name: string }[]>([]);

  const save = async (form: FormData) => {
    setTeam([]);
    const body: Termination = {
      endDate: dayAfter(textOf(form, 'endDate')),
      reason: textOf(form, 'reason') as EndReason,
    };
    try {
      await api(`/api/app/employees/${person.id}/termination`, { method: 'POST', body });
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== 'has_reports') throw error;
      const prefix = 'reports.';
      setTeam(
        Object.entries(error.fields).map(([path, name]) => ({
          id: path.slice(prefix.length),
          name,
        })),
      );
      // Its own words name the day after the last one, and everybody once more.
      const message = `Someone still reports to ${person.firstName} after that day. They need another manager first.`;
      throw new ApiError(error.status, error.code, message);
    }
    await reload();
  };

  return (
    <FormDialog
      title={`End the employment of ${person.firstName} ${person.lastName}`}
      action="End employment"
      danger
      save={save}
      onClose={onClose}
    >
      {team.length > 0 && (
        <ul aria-label="People who need another manager">
          {team.map(({ id, name }) => (
            <li key={id}>
              <Link to={`/people/${id}/manager`}>{name}</Link>
            </li>
          ))}
        </ul>
      )}
      <Field
        label="Last day worked"
        name="endDate"
        type="date"
        data-autofocus
        min={person.startDate}
        value={last}
        onChange={(event) => setLast(event.target.value)}
      />
      <SelectField
        label="Reason"
        name="reason"
        defaultValue=""
        hint="Only people who can end this employment see it."
      >
        <option value="">Choose a reason</option>
        {Object.entries(endReasonLabels).map(([reason, label]) => (
          <option key={reason} value={reason}>
            {label}
          </option>
        ))}
      </SelectField>
      {isWholeDay(last) && last < today ? (
        <p className="notice">
          This day is over, so the account is closed at once and you cannot take it back.
        </p>
      ) : (
        <p>
          {person.firstName} can see the last day on their profile as soon as you save it.
          Colleagues and their manager cannot, so talk to them yourself. You can take it back until
          the day is over.
        </p>
      )}
    </FormDialog>
  );
}

function TakeBackDialog({ person, endDate, onClose }: DialogProps & { endDate: string }) {
  const reload = useReloadPeople();
  return (
    <FormDialog
      title={`Keep ${person.firstName} ${person.lastName}?`}
      action="Take it back"
      save={async () => {
        await api(`/api/app/employees/${person.id}/termination`, { method: 'DELETE' });
        await reload();
      }}
      onClose={onClose}
    >
      <p>
        {formatDay(lastDay(endDate))} is not the last day any more. What was planned for later comes
        back, unless something else has been decided in the meantime. Have a look at the job and the
        manager afterwards.
      </p>
    </FormDialog>
  );
}
