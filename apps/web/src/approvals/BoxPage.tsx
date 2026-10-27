import type { Approval, ApprovalBox } from '@crewledger/contracts';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router';
import { DataTable, Pager, type Column } from '../shared/DataTable';
import { withDaysWritten } from '../shared/dates';
import { Moment } from '../shared/Moment';
import { Badge, Button, EmptyState, ErrorMessage, Loading } from '../shared/ui';
import { DecisionDialog, type Decision } from './DecisionDialog';
import { boxQuery } from './queries';
import { Steps } from './Steps';

const texts: Record<ApprovalBox, { label: string; empty: string; hint: string }> = {
  waiting: {
    label: 'Requests that wait for you',
    empty: 'Nothing waits for you',
    hint: 'When someone needs your approval, it shows up here and in the navigation.',
  },
  sent: {
    label: 'Requests that you sent',
    empty: 'You have not asked for anything yet',
    hint: 'What you ask for shows up here, with everyone who has to agree.',
  },
  done: {
    label: 'Requests that you decided',
    empty: 'You have not decided anything yet',
    hint: 'Also what someone else decided in your place shows up here.',
  },
};

const states = {
  waiting: { label: 'Waiting', tone: 'warning' },
  approved: { label: 'Approved', tone: 'good' },
  rejected: { label: 'Rejected', tone: 'bad' },
  cancelled: { label: 'Withdrawn', tone: 'neutral' },
} as const satisfies Record<Approval['status'], unknown>;

const subject: Column<Approval> = {
  header: 'Request',
  render: ({ summary, link, onBehalfOf }) => (
    <>
      <Link to={link}>{withDaysWritten(summary)}</Link>
      {onBehalfOf && <span className="cell-note">for {onBehalfOf.name}</span>}
    </>
  ),
};
const from: Column<Approval> = { header: 'From', render: ({ requestedBy }) => requestedBy.name };
const sent: Column<Approval> = {
  header: 'Sent',
  render: ({ requestedAt }) => <Moment at={requestedAt} />,
};
/** Empty for most. A policy says which steps go to someone above when nobody answers. */
const answerBy: Column<Approval> = {
  header: 'Answer by',
  render: ({ steps, stepId }) => {
    const dueAt = steps.find((step) => step.id === stepId)?.dueAt;
    return dueAt && <Moment at={dueAt} />;
  },
};
const state: Column<Approval> = {
  header: 'State',
  render: ({ status }) => <Badge tone={states[status].tone}>{states[status].label}</Badge>,
};
const steps: Column<Approval> = {
  header: 'Who decides',
  render: (approval) => <Steps steps={approval.steps} />,
};

const columns: Record<ApprovalBox, Column<Approval>[]> = {
  waiting: [subject, from, sent, answerBy],
  sent: [subject, sent, state, steps],
  done: [subject, from, state, steps],
};

export function BoxPage({ box }: { box: ApprovalBox }) {
  const cursor = useSearchParams()[0].get('cursor') ?? undefined;
  const approvals = useQuery({ ...boxQuery(box, cursor), placeholderData: keepPreviousData });
  const [deciding, setDeciding] = useState<{ approval: Approval; decision: Decision } | null>(null);
  const text = texts[box];
  // Someone has decided on the last one of a later page. There can still be others before it.
  const isPastTheEnd =
    cursor !== undefined && approvals.data?.items.length === 0 && !approvals.isPlaceholderData;

  const action = (approval: Approval, decision: Decision, label: string) => (
    <Button
      variant={decision === 'approve' ? 'primary' : 'secondary'}
      aria-label={`${label}: ${withDaysWritten(approval.summary)}`}
      onClick={() => setDeciding({ approval, decision })}
    >
      {label}
    </Button>
  );
  const decide: Column<Approval> = {
    header: 'Decide',
    isAction: true,
    render: (approval) => (
      <span className="button-row">
        {action(approval, 'approve', 'Approve')}
        {action(approval, 'reject', 'Reject')}
      </span>
    ),
  };

  return (
    <>
      {approvals.isPending && <Loading />}
      {approvals.isError && (
        <ErrorMessage error={approvals.error} retry={() => void approvals.refetch()} />
      )}
      {isPastTheEnd && <Navigate to={{ search: '' }} replace />}
      {approvals.data?.items.length === 0 && !isPastTheEnd && (
        <EmptyState title={text.empty}>
          <p>{text.hint}</p>
        </EmptyState>
      )}
      {approvals.data && approvals.data.items.length > 0 && (
        <DataTable
          label={text.label}
          columns={box === 'waiting' ? [...columns.waiting, decide] : columns[box]}
          rows={approvals.data.items}
          // Someone can decide two steps of one request, for two people.
          rowKey={(approval) => approval.stepId ?? approval.id}
        />
      )}
      <Pager label={`Pages of ${text.label}`} nextCursor={approvals.data?.nextCursor ?? null} />
      {deciding && <DecisionDialog {...deciding} onClose={() => setDeciding(null)} />}
    </>
  );
}
