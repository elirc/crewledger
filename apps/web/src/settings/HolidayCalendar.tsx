import type { CalendarChoice, Holiday, HolidayCalendarList } from '@crewledger/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../shared/api';
import { DataTable } from '../shared/DataTable';
import { formatDay } from '../shared/dates';
import { Field, SelectField, textOf } from '../shared/form';
import { FormDialog } from '../shared/FormDialog';
import { useMe } from '../shared/me';
import { Badge, Button, ErrorMessage, Loading } from '../shared/ui';

const calendarsKey = ['holiday-calendars'];

/** Which public holidays count, and from when. A choice counts until the next one starts. */
export function HolidayCalendar() {
  const today = useMe().today ?? '';
  const calendars = useQuery({
    queryKey: calendarsKey,
    queryFn: ({ signal }) => api<HolidayCalendarList>('/api/app/holiday-calendars', { signal }),
  });
  const [choosing, setChoosing] = useState(false);
  const { items = [], choices = [] } = calendars.data ?? {};
  const inUse = choices.findLast((choice) => choice.from <= today);

  return (
    <section className="section" aria-labelledby="holidays-heading">
      <h2 id="holidays-heading">Public holidays</h2>
      {calendars.isPending && <Loading />}
      {calendars.isError && (
        <ErrorMessage error={calendars.error} retry={() => void calendars.refetch()} />
      )}
      {calendars.data && (
        <>
          {choices.length === 0 ? (
            <p>No calendar has been chosen, so there are no public holidays.</p>
          ) : (
            <DataTable
              label="Holiday calendars over time"
              rows={choices}
              rowKey={(choice) => choice.from}
              columns={[
                { header: 'Calendar', render: (choice) => nameOf(items, choice) },
                { header: 'From', render: (choice) => formatDay(choice.from) },
                {
                  header: 'State',
                  render: (choice) => {
                    if (choice === inUse) return <Badge tone="good">In use</Badge>;
                    return <Badge>{choice.from > today ? 'Planned' : 'Over'}</Badge>;
                  },
                },
              ]}
            />
          )}
          <Button variant="secondary" onClick={() => setChoosing(true)}>
            Choose a calendar
          </Button>
        </>
      )}
      {choosing && calendars.data && (
        <ChooseDialog list={calendars.data} today={today} onClose={() => setChoosing(false)} />
      )}
    </section>
  );
}

function ChooseDialog({
  list,
  today,
  onClose,
}: {
  list: HolidayCalendarList;
  today: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [calendarId, setCalendarId] = useState(list.items[0]?.id ?? '');
  const [entered, setFrom] = useState('');
  // While someone types the year 2026, it is 0002 and 0020 first.
  const from = entered >= '1900-01-01' ? entered : '';
  // The API takes away every choice for the same or a later day, also one that is in use.
  const replaced = from ? list.choices.filter((choice) => choice.from >= from) : [];

  return (
    <FormDialog
      title="Choose a holiday calendar"
      action="Choose"
      onClose={onClose}
      save={async (form) => {
        const body: CalendarChoice = {
          calendarId: textOf(form, 'calendarId') || null,
          from: textOf(form, 'from'),
        };
        await api('/api/app/company/holiday-calendar', { method: 'PUT', body });
        await queryClient.invalidateQueries({ queryKey: calendarsKey });
      }}
    >
      <SelectField
        label="Calendar"
        name="calendarId"
        value={calendarId}
        onChange={(event) => setCalendarId(event.target.value)}
      >
        {list.items.map((calendar) => (
          <option key={calendar.id} value={calendar.id}>
            {calendar.name}
          </option>
        ))}
        <option value="">No calendar, and no public holidays</option>
      </SelectField>
      <Field
        label="First day"
        name="from"
        type="date"
        min="1900-01-01"
        value={entered}
        onChange={(event) => setFrom(event.target.value)}
        hint="The days before it keep the calendar they have."
      />
      {from && from < today && (
        <p>
          This day is in the past. If pay from then on is corrected later, the new calendar decides
          which days were public holidays.
        </p>
      )}
      {replaced.length > 0 && (
        <div className="notice">
          <p>This takes the place of:</p>
          <ul>
            {replaced.map((choice) => (
              <li key={choice.from}>
                {nameOf(list.items, choice)} from {formatDay(choice.from)}
                {choice.from <= today && ', which has started already'}
              </li>
            ))}
          </ul>
        </div>
      )}
      {calendarId && <Preview calendarId={calendarId} year={(from || today).slice(0, 4)} />}
    </FormDialog>
  );
}

function Preview({ calendarId, year }: { calendarId: string; year: string }) {
  const holidays = useQuery({
    queryKey: [...calendarsKey, calendarId, year],
    queryFn: ({ signal }) =>
      api<{ items: Holiday[] }>(`/api/app/holiday-calendars/${calendarId}/holidays`, {
        query: { from: `${year}-01-01`, to: `${Number(year) + 1}-01-01` },
        signal,
      }),
  });
  if (!holidays.data) return null;
  if (holidays.data.items.length === 0) {
    return <p className="notice">Nobody has filled in the holidays of {year} yet.</p>;
  }
  return (
    <details>
      <summary>
        Public holidays in {year}: {holidays.data.items.length}
      </summary>
      <ul>
        {holidays.data.items.map((holiday) => (
          <li key={holiday.day}>
            {formatDay(holiday.day)}: {holiday.name}
          </li>
        ))}
      </ul>
    </details>
  );
}

const nameOf = (items: HolidayCalendarList['items'], { calendarId }: CalendarChoice) =>
  calendarId === null
    ? 'No calendar'
    : (items.find((calendar) => calendar.id === calendarId)?.name ?? 'Unknown calendar');
