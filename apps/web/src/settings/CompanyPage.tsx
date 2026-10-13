import type { CompanyDetails, TimeZoneList, UpdateCompany } from '@crewledger/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../shared/api';
import { Fact } from '../shared/Fact';
import { Field, Form, SelectField, textOf } from '../shared/form';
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

function Details({ company }: { company: CompanyDetails }) {
  // The page may load the company again while someone types. Compare with what they started
  // from, so that we do not undo what a colleague has changed in the meantime.
  const [opened, setOpened] = useState(company);
  const queryClient = useQueryClient();
  const zones = useQuery({
    queryKey: ['time-zones'],
    queryFn: ({ signal }) => api<TimeZoneList>('/api/app/company/time-zones', { signal }),
    staleTime: Infinity,
  });
  const save = useMutation({
    mutationFn: (body: UpdateCompany) =>
      api<CompanyDetails>('/api/app/company', { method: 'PATCH', body }),
    onSuccess: (updated) => {
      setOpened(updated);
      queryClient.setQueryData(companyKey, updated);
      // The name is at the top of every page, and the time zone decides which day it is.
      void queryClient.invalidateQueries({ queryKey: meQuery.queryKey });
    },
  });

  const submit = (form: FormData) => {
    const name = textOf(form, 'name').trim();
    const timeZone = textOf(form, 'timeZone');
    const weekStartsOn = Number(textOf(form, 'weekStartsOn'));
    save.mutate({
      ...(name !== opened.name && { name }),
      ...(timeZone !== opened.timeZone && { timeZone }),
      ...(weekStartsOn !== opened.weekStartsOn && { weekStartsOn }),
    });
  };
  const names = zones.data?.items ?? [];

  return (
    <section className="section" aria-label="Details">
      <Form
        error={save.error}
        onSubmit={submit}
        onChange={() => {
          if (save.isSuccess) save.reset();
        }}
      >
        <Field label="Name" name="name" maxLength={120} defaultValue={company.name} />
        <SelectField
          // The choice is not in the list until the list is there, so start again with it.
          key={names.length}
          label="Time zone"
          name="timeZone"
          defaultValue={company.timeZone}
          hint={
            zones.isError
              ? 'The other time zones did not load. Open the page again to choose one.'
              : 'Decides which day it is for everyone here.'
          }
        >
          {(names.includes(company.timeZone) ? names : [company.timeZone, ...names]).map((name) => (
            <option key={name}>{name}</option>
          ))}
        </SelectField>
        <SelectField
          label="Weeks start on"
          name="weekStartsOn"
          defaultValue={company.weekStartsOn}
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
            {save.isSuccess && 'Saved'}
          </p>
        </div>
      </Form>
      <dl className="facts">
        <Fact label="Currency">{company.currency}</Fact>
        <Fact label="Short name in links">{company.slug}</Fact>
      </dl>
      <p className="muted">These two cannot be changed.</p>
    </section>
  );
}
