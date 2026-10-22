import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../shared/api';
import { DataTable } from '../shared/DataTable';
import { FormDialog } from '../shared/FormDialog';
import { formatHours } from '../shared/hours';
import { useMe } from '../shared/me';
import { Button, EmptyState, ErrorMessage, Loading } from '../shared/ui';
import { ChangedDays, changedDays, useFirstDay, useMayChange, withDates } from './dated';
import { JobFields, jobFrom } from './JobFields';
import { employmentTypeLabels } from './labels';
import { usePerson } from './ProfileLayout';
import { historyQuery, useReloadPeople, type Entry } from './queries';

type JobEntry = Entry<'job'>;

const describe = (job: JobEntry) => `${job.position.title}, ${job.department.name}`;

export function JobPage() {
  const person = usePerson();
  const today = useMe().today ?? '';
  const mayChange = useMayChange(person);
  const jobs = useQuery(historyQuery(person.id, 'job'));
  const [changing, setChanging] = useState(false);
  return (
    <section aria-labelledby="job-heading">
      <div className="section-header">
        <h2 id="job-heading">Job history</h2>
        {mayChange && jobs.data && <Button onClick={() => setChanging(true)}>Change job</Button>}
      </div>
      {jobs.isPending && <Loading />}
      {jobs.isError && <ErrorMessage error={jobs.error} retry={() => void jobs.refetch()} />}
      {jobs.data?.items.length === 0 && <EmptyState title="No job has been recorded" />}
      {jobs.data && jobs.data.items.length > 0 && (
        <DataTable
          label="Job history"
          rows={jobs.data.items}
          rowKey={(job) => job.effectiveFrom}
          columns={withDates<JobEntry>(today, [
            { header: 'Position', render: (job) => job.position.title },
            { header: 'Department', render: (job) => job.department.name },
            { header: 'Contract', render: (job) => employmentTypeLabels[job.employmentType] },
            { header: 'Hours a week', render: (job) => formatHours(job.weeklyMinutes) },
          ])}
        />
      )}
      {changing && jobs.data && (
        <ChangeDialog jobs={jobs.data.items} onClose={() => setChanging(false)} />
      )}
    </section>
  );
}

function ChangeDialog({ jobs, onClose }: { jobs: JobEntry[]; onClose: () => void }) {
  const person = usePerson();
  const reload = useReloadPeople();
  const first = useFirstDay(person);
  // The API gets the whole job. What nobody touches has to be what is true on the first day, or
  // a change of hours would take back a promotion that is planned before it. Newest first.
  const start = jobs.find((job) => job.effectiveFrom <= first.day) ?? jobs.at(-1);
  return (
    <FormDialog
      title={`Change the job of ${person.firstName} ${person.lastName}`}
      action="Change"
      onClose={onClose}
      save={async (form) => {
        const body = { ...changedDays(form), ...jobFrom(form) };
        await api(`/api/app/employees/${person.id}/job-changes`, { method: 'POST', body });
        await reload();
      }}
    >
      <ChangedDays person={person} first={first} entries={jobs} describe={describe} />
      {start && (
        <p className="muted" role="status">
          Starts with the job on the first day: {describe(start)}.
        </p>
      )}
      {/* The fields only look at the job once, so another one needs new fields. */}
      <JobFields key={start?.effectiveFrom} job={start} />
    </FormDialog>
  );
}
