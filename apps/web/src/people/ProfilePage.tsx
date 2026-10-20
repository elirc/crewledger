import type { EmployeeProfile } from '@crewledger/contracts';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDay, lastDay } from '../shared/dates';
import { Fact } from '../shared/Fact';
import { Button, EmailAddress } from '../shared/ui';
import { AsOf } from './AsOf';
import { ContactForm } from './ContactForm';
import { endReasonLabels } from './labels';
import { usePerson } from './ProfileLayout';
import { StatusBadge } from './status';

export function ProfilePage() {
  const person = usePerson();
  return (
    <>
      <dl className="facts">
        <Fact label="Status">
          <StatusBadge status={person.status} />
        </Fact>
        <Fact label="Employee number">{person.number}</Fact>
        <Fact label="Work email">
          <a href={`mailto:${person.workEmail}`}>
            <EmailAddress>{person.workEmail}</EmailAddress>
          </a>
        </Fact>
        <Fact label="First day">{formatDay(person.startDate)}</Fact>
        {/* The first or the last one. Whoever works here has one for each day, which is below. */}
        {person.status !== 'active' && person.manager && (
          <Fact label="Manager">
            <Link to={`/people/${person.manager.id}`}>{person.manager.name}</Link>
          </Fact>
        )}
      </dl>
      <AsOf person={person} />
      {person.private && <PrivatePart person={person} details={person.private} />}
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
    <section className="section" aria-labelledby="private-heading">
      <h2 id="private-heading">Private details</h2>
      <p className="muted">
        {person.isSelf
          ? 'Only you, HR, payroll and company administrators can see this. Only you and payroll see your whole national ID.'
          : 'Colleagues and managers cannot see this.'}
      </p>
      <dl className="facts">
        <Fact label="Date of birth">{details.birthDate && formatDay(details.birthDate)}</Fact>
        <Fact label="National ID">{details.nationalId}</Fact>
        {details.endDate && <Fact label="Last day">{formatDay(lastDay(details.endDate))}</Fact>}
        {details.endReason && (
          <Fact label="Why they leave">{endReasonLabels[details.endReason]}</Fact>
        )}
        {!editing && (
          <>
            <Fact label="Phone">{details.phone}</Fact>
            <Fact label="Personal email">
              {details.personalEmail && <EmailAddress>{details.personalEmail}</EmailAddress>}
            </Fact>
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
