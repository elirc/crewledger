import type { ApprovalStepDetails } from '@crewledger/contracts';
import { Moment } from '../shared/Moment';
import { stepLabels } from './labels';

/** Everyone who has to agree, in their order, and what they said. */
export function Steps({ steps }: { steps: ApprovalStepDetails[] }) {
  return (
    <ol className="steps">
      {steps.map((step) => (
        <li key={step.id}>
          <Outcome step={step} />
          {step.comment && <blockquote>{step.comment}</blockquote>}
        </li>
      ))}
    </ol>
  );
}

function Outcome({ step }: { step: ApprovalStepDetails }) {
  const { status, assignee, escalatedFrom, decidedBy, decidedAt, dueAt } = step;
  const who = assignee?.name ?? stepLabels[step.kind];
  if (status === 'upcoming') return `${who} is next`;
  if (status === 'skipped') return `${who} does not have to decide any more`;
  if (status === 'waiting') {
    return (
      <>
        Waits for {who}
        {escalatedFrom && `, because ${escalatedFrom.name} did not answer in time`}
        {dueAt && (
          <>
            {' '}
            until <Moment at={dueAt} />, and then for someone else
          </>
        )}
      </>
    );
  }
  return (
    <>
      {status === 'approved' ? 'Approved' : 'Rejected'} by {decidedBy?.name ?? who}
      {decidedBy && assignee && decidedBy.id !== assignee.id && ` for ${assignee.name}`}
      {decidedAt && (
        <>
          , <Moment at={decidedAt} />
        </>
      )}
    </>
  );
}
