import type { EmployeeProfile } from '@crewledger/contracts';
import { useState } from 'react';
import type { Column } from '../shared/DataTable';
import { dayAfter, formatDay, isWholeDay, lastDay } from '../shared/dates';
import { Field, invalid, textOf } from '../shared/form';
import { can, useMe } from '../shared/me';
import { Badge } from '../shared/ui';

/** Something that is true from one day until before another one, or without an end. */
export interface Dated {
  effectiveFrom: string;
  effectiveTo: string | null;
}

/** A table of history starts with the days and ends with the state. */
export function withDates<T extends Dated>(today: string, columns: Column<T>[]): Column<T>[] {
  return [
    { header: 'First day', render: (entry) => formatDay(entry.effectiveFrom) },
    {
      header: 'Last day',
      render: ({ effectiveTo }) =>
        effectiveTo ? formatDay(lastDay(effectiveTo)) : <span className="muted">No end</span>,
    },
    ...columns,
    { header: 'State', render: (entry) => <State entry={entry} today={today} /> },
  ];
}

function State({ entry, today }: { entry: Dated; today: string }) {
  if (entry.effectiveFrom > today) return <Badge tone="warning">Planned</Badge>;
  if (entry.effectiveTo !== null && entry.effectiveTo <= today) return <Badge>Over</Badge>;
  return <Badge tone="good">Today</Badge>;
}

/**
 * Whether the reader may change the job and the manager of this person. For somebody else, that
 * takes the same as changing their contact details. For themself, only the whole company counts.
 */
export function useMayChange(person: EmployeeProfile): boolean {
  const me = useMe();
  return person.isSelf ? can(me, 'employee.update', 'company') : person.canUpdateContact;
}

/** The first day of a change, which decides what the rest of the form starts with. */
export function useFirstDay(person: EmployeeProfile) {
  const today = useMe().today ?? '';
  const [entered, setEntered] = useState(today > person.startDate ? today : person.startDate);
  const [day, setDay] = useState(entered);
  const enter = (value: string) => {
    setEntered(value);
    // Not for half a year while someone types, or the rest of the form would change with it.
    if (isWholeDay(value)) setDay(value);
  };
  return { entered, enter, day };
}

/**
 * The days of a change, for a form. The page speaks about the last day that is included. Says
 * which entries the change takes the place of, because that is easy to overlook.
 */
export function ChangedDays<T extends Dated>({
  person,
  first,
  entries,
  describe,
}: {
  person: EmployeeProfile;
  first: ReturnType<typeof useFirstDay>;
  entries: T[];
  describe: (entry: T) => string;
}) {
  const { entered: from, enter } = first;
  const [last, setLast] = useState('');
  const end = dayAfter(last);
  // Also one that starts on the first day itself, because nothing is left of it.
  const replaced = entries.filter(
    ({ effectiveFrom }) =>
      isWholeDay(from) && effectiveFrom >= from && (end === '' || effectiveFrom < end),
  );
  return (
    <>
      <div className="field-row">
        <Field
          label="First day"
          name="effectiveFrom"
          type="date"
          min={person.startDate}
          value={from}
          onChange={(event) => enter(event.target.value)}
        />
        <Field
          label="Last day, if there is one"
          name="effectiveTo"
          type="date"
          min={from}
          value={last}
          onChange={(event) => setLast(event.target.value)}
        />
      </div>
      {replaced.length > 0 && (
        <div className="notice">
          <p>For these days, this takes the place of:</p>
          <ul>
            {replaced.map((entry) => (
              <li key={entry.effectiveFrom}>
                {describe(entry)} from {formatDay(entry.effectiveFrom)}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

/** What `ChangedDays` has in it, as the API wants it. */
export function changedDays(form: FormData): Dated {
  const effectiveFrom = textOf(form, 'effectiveFrom');
  const last = textOf(form, 'effectiveTo');
  // The API would say this about the day after, which is not the one on the page.
  if (last !== '' && last < effectiveFrom) {
    throw invalid({ effectiveTo: 'Choose the first day or a later one' });
  }
  return { effectiveFrom, effectiveTo: dayAfter(last) || null };
}
