import type { CompanyDetails, TimeZoneList, UpdateCompany } from '@crewledger/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../shared/api';
import { Fact } from '../shared/Fact';
import { Field, Form, SelectField } from '../shared/form';
import { meQuery } from '../shared/me';
import { Button, ErrorMessage, Loading, PageHeader } from '../shared/ui';
import { HolidayCalendar } from './HolidayCalendar';

const companyKey = ['company'];
const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function CompanyPage() {
  const company = useQuery({
    queryKey: companyKey,
    queryFn: ({ signal }) => api<CompanyDetails>('/api/app/company', { signal }),
  });
  return (
    <>
      <PageHeader title="Company" />
      {company.isPending && <Loading />}
      {company.isLoadingError && (
        <ErrorMessage error={company.error} retry={() => void company.refetch()} />
      )}
      {company.data && <Details company={company.data} />}
      <HolidayCalendar />
    </>
  );
}

/** Without the values that `current` has as well, so they are not sent for no reason. */
const differing = (changes: UpdateCompany, current: UpdateCompany) =>
  Object.fromEntries(
    Object.entries(changes).filter(([key, value]) => value !== current[key as keyof UpdateCompany]),
  ) as UpdateCompany;

function Details({ company }: { company: CompanyDetails }) {
  // Only what someone changed here and has not saved. The other fields show what the company
  // has now, so saving never sends back a value that a colleague has replaced in the meantime.
  const [changes, setChanges] = useState<UpdateCompany>({});
  const queryClient = useQueryClient();
  const zones = useQuery({
    queryKey: ['time-zones'],
    queryFn: ({ signal }) => api<TimeZoneList>('/api/app/company/time-zones', { signal }),
    staleTime: Infinity,
  });
  const save = useMutation({
    mutationFn: (body: UpdateCompany) =>
      api<CompanyDetails>('/api/app/company', { method: 'PATCH', body }),
    onSuccess: (updated, sent) => {
      queryClient.setQueryData(companyKey, updated);
      // Someone may have gone on typing while it was being saved.
      setChanges((current) => differing(current, sent));
      // The name is at the top of every page, and the time zone decides which day it is.
      void queryClient.invalidateQueries({ queryKey: meQuery.queryKey });
    },
  });
  const change = (changed: UpdateCompany) => {
    // A field that is back to what it was is not a change. A colleague may still change it.
    setChanges(differing({ ...changes, ...changed }, company));
    if (save.isSuccess) save.reset();
  };
  const shown = { ...company, ...changes };
  const names = zones.data?.items ?? [];

  return (
    <section className="section" aria-label="Details">
      <Form error={save.error} onSubmit={() => save.mutate(changes)}>
        <Field
          label="Name"
          name="name"
          maxLength={120}
          value={shown.name}
          onChange={(event) => change({ name: event.target.value })}
        />
        <SelectField
          label="Time zone"
          name="timeZone"
          value={shown.timeZone}
          onChange={(event) => change({ timeZone: event.target.value })}
          hint={
            zones.isError
              ? 'The other time zones did not load. Open the page again to choose one.'
              : 'Decides which day it is for everyone here.'
          }
        >
          {(names.includes(shown.timeZone) ? names : [shown.timeZone, ...names]).map((name) => (
            <option key={name}>{name}</option>
          ))}
        </SelectField>
        <SelectField
          label="Weeks start on"
          name="weekStartsOn"
          value={shown.weekStartsOn}
          onChange={(event) => change({ weekStartsOn: Number(event.target.value) })}
          hint="For calendars. Pay by the week does not depend on it."
        >
          {weekdays.map((name, index) => (
            <option key={name} value={index + 1}>
              {name}
            </option>
          ))}
        </SelectField>
        <div className="form-actions">
          <Button type="submit" busy={save.isPending}>
            Save
          </Button>
          <p className="saved" role="status">
            {save.isSuccess && Object.keys(changes).length === 0 && 'Saved'}
          </p>
        </div>
      </Form>
      <p className="muted">The currency and the short name cannot be changed.</p>
      <dl className="facts">
        <Fact label="Currency">{company.currency}</Fact>
        <Fact label="Short name in links">{company.slug}</Fact>
      </dl>
    </section>
  );
}
