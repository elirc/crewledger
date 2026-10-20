import type { EmployeeProfile } from '@crewledger/contracts';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDay, isWholeDay } from '../shared/dates';
import { Fact } from '../shared/Fact';
import { Field } from '../shared/form';
import { formatHours } from '../shared/hours';
import { useMe } from '../shared/me';
import { ErrorMessage, Loading } from '../shared/ui';
import { describePay, employmentTypeLabels } from './labels';
import { asOfQuery } from './queries';

/** Someone's job, manager and pay on a day, starting with today. */
export function AsOf({ person }: { person: EmployeeProfile }) {
  const today = useMe().today ?? '';
  // Plans are private, and the API refuses to say anything about them to anybody else.
  const seesPlans = person.private !== undefined;
  const isComing = person.status === 'starting' && seesPlans;
  const [entered, setEntered] = useState(isComing ? person.startDate : today);
  const isHidden = entered > today && !seesPlans;
  const facts = useQuery({
    ...asOfQuery(person.id, isWholeDay(entered) && !isHidden ? entered : today),
    placeholderData: keepPreviousData,
  });

  return (
    <section className="section" aria-labelledby="as-of-heading">
      <h2 id="as-of-heading">Job</h2>
      <Field
        label="As of"
        type="date"
        min="1900-01-01"
        max={seesPlans ? undefined : today}
        value={entered}
        onChange={(event) => setEntered(event.target.value)}
        error={isHidden ? 'Choose today or an earlier day' : undefined}
      />
      {facts.isPending && <Loading />}
      {facts.isError && <ErrorMessage error={facts.error} retry={() => void facts.refetch()} />}
      {facts.data && (
        <>
          <p role="status">
            {facts.data.job
              ? `On ${formatDay(facts.data.day)}:`
              : `${person.firstName} does not have a job here on ${formatDay(facts.data.day)}.`}
          </p>
          {facts.data.job && (
            <dl className="facts">
              <Fact label="Position">{facts.data.job.position.title}</Fact>
              <Fact label="Department">{facts.data.job.department.name}</Fact>
              <Fact label="Contract">{employmentTypeLabels[facts.data.job.employmentType]}</Fact>
              <Fact label="Hours a week">{formatHours(facts.data.job.weeklyMinutes)}</Fact>
              <Fact label="Reports to">
                {facts.data.manager ? (
                  <Link to={`/people/${facts.data.manager.id}`}>{facts.data.manager.name}</Link>
                ) : (
                  'Nobody'
                )}
              </Fact>
              {facts.data.compensation && (
                <Fact label="Pay">{describePay(facts.data.compensation)}</Fact>
              )}
            </dl>
          )}
        </>
      )}
    </section>
  );
}
