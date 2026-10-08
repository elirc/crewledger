import type { EmployeeProfile } from '@crewledger/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { api, ApiError } from '../shared/api';
import { lastDay } from '../shared/dates';
import { NotFound } from '../shared/errors';
import { Button, ErrorMessage, Loading } from '../shared/ui';
import { ContactForm } from './ContactForm';
import { statusLabels } from './status';

export function ProfilePage() {
  const { id = '' } = useParams();
  const profile = useQuery({
    queryKey: ['employees', id],
    queryFn: ({ signal }) => api<EmployeeProfile>(`/api/app/employees/${id}`, { signal }),
  });
  if (profile.isPending) return <Loading />;
  if (profile.isLoadingError) {
    // 422 is an address that does not even look like an ID.
    return profile.error instanceof ApiError && [404, 422].includes(profile.error.status) ? (
      <NotFound />
    ) : (
      <ErrorMessage error={profile.error} retry={() => void profile.refetch()} />
    );
  }
  const person = profile.data;
  return (
    <>
      {/* Loading it again failed. What we have stays, and so does a form that is open. */}
      {profile.isError && (
        <ErrorMessage error={profile.error} retry={() => void profile.refetch()} />
      )}
      <h1>
        {person.firstName} {person.lastName}
      </h1>
      <p className="lead">
        {[person.positionTitle, person.departmentName].filter(Boolean).join(', ')}
      </p>
      <dl className="facts">
        <Fact label="Status">{statusLabels[person.status]}</Fact>
        <Fact label="Employee number">{person.number}</Fact>
        <Fact label="Work email">
          <a href={`mailto:${person.workEmail}`}>{person.workEmail}</a>
        </Fact>
        <Fact label="Manager">
          {person.manager && <Link to={`/people/${person.manager.id}`}>{person.manager.name}</Link>}
        </Fact>
        <Fact label="First day">{person.startDate}</Fact>
      </dl>
      {person.private && <PrivatePart key={person.id} person={person} details={person.private} />}
    </>
  );
}

function PrivatePart({
  person,
  details,
}: {
  person: EmployeeProfile;
  details: NonNullable<EmployeeProfile['private']>;
}) {
  const [editing, setEditing] = useState(false);
  return (
    <section aria-labelledby="private-heading">
      <h2 id="private-heading">Private details</h2>
      <p className="muted">
        {person.isSelf
          ? 'Only you, HR, payroll and company administrators can see this. Only you and payroll see your whole national ID.'
          : 'Colleagues and managers cannot see this.'}
      </p>
      <dl className="facts">
        <Fact label="Date of birth">{details.birthDate}</Fact>
        <Fact label="National ID">{details.nationalId}</Fact>
        {details.endDate && <Fact label="Last day">{lastDay(details.endDate)}</Fact>}
        {!editing && (
          <>
            <Fact label="Phone">{details.phone}</Fact>
            <Fact label="Personal email">{details.personalEmail}</Fact>
            <Fact label="Address">{details.address}</Fact>
          </>
        )}
      </dl>
      {editing ? (
        <ContactForm person={person} details={details} onDone={() => setEditing(false)} />
      ) : (
        person.canUpdateContact && (
          <Button variant="secondary" onClick={() => setEditing(true)}>
            Change contact details
          </Button>
        )
      )}
    </section>
  );
}

function Fact({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children || <span className="muted">Not set</span>}</dd>
    </div>
  );
}
