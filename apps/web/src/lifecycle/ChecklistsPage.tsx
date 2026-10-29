import type {
  ChecklistAssignee,
  ChecklistDetails,
  ChecklistTaskDetails,
} from '@crewledger/contracts';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { Link, Outlet, useSearchParams } from 'react-router';
import { api } from '../shared/api';
import { Pager } from '../shared/DataTable';
import { formatDay } from '../shared/dates';
import { can, useMe } from '../shared/me';
import { Moment } from '../shared/Moment';
import { pageHasHeard } from '../shared/query-client';
import { Badge, EmptyState, ErrorMessage, Loading, PageHeader, Tabs } from '../shared/ui';
import { checklistsKey, checklistsQuery, type ChecklistBox } from './queries';

const assigneeLabels: Record<ChecklistAssignee, string> = {
  employee: 'the person',
  manager: 'the manager',
  hr: 'HR',
  it: 'IT',
};

export function ChecklistsLayout() {
  const me = useMe();
  const seesOthers = (['line', 'dept', 'company'] as const).some((scope) =>
    can(me, 'checklist.read', scope),
  );
  return (
    <>
      <PageHeader title="Checklists" />
      {seesOthers && (
        <Tabs
          label="Checklists"
          tabs={[
            { to: '/checklists', label: 'Yours' },
            { to: '/checklists/people', label: 'Other people' },
          ]}
        />
      )}
      <Outlet />
    </>
  );
}

export function ChecklistsPage({ box }: { box: ChecklistBox }) {
  const cursor = useSearchParams()[0].get('cursor') ?? undefined;
  const checklists = useQuery({
    ...checklistsQuery(box, cursor),
    placeholderData: keepPreviousData,
  });
  return (
    <>
      {checklists.isPending && <Loading />}
      {checklists.isError && (
        <ErrorMessage error={checklists.error} retry={() => void checklists.refetch()} />
      )}
      {checklists.data?.items.length === 0 && <Nothing box={box} />}
      {checklists.data?.items.map((checklist) => (
        <Checklist key={checklist.id} checklist={checklist} isMine={box === 'mine'} />
      ))}
      <Pager label="Pages of checklists" nextCursor={checklists.data?.nextCursor ?? null} />
    </>
  );
}

function Nothing({ box }: { box: ChecklistBox }) {
  const me = useMe();
  if (box === 'mine') {
    return (
      <EmptyState title="You have no checklist">
        <p>People get one when they start here.</p>
      </EmptyState>
    );
  }
  // A manager does not get to see that someone is going to leave. An empty list must not look
  // as if it said that nobody is.
  const seesLeavers =
    can(me, 'employee.read_private', 'dept') || can(me, 'employee.read_private', 'company');
  return (
    <EmptyState title="No checklists">
      <p>
        {seesLeavers
          ? 'There is one for everyone who joins, and one for everyone who leaves.'
          : 'There is one for everyone who joins your team. HR has the ones for people who leave.'}
      </p>
    </EmptyState>
  );
}

function Checklist({ checklist, isMine }: { checklist: ChecklistDetails; isMine: boolean }) {
  const { kind, employee, tasks } = checklist;
  const headingId = useId();
  const joins = kind === 'onboarding';
  const done = tasks.filter((task) => task.completedAt !== null).length;
  return (
    <section className="section" aria-labelledby={headingId}>
      <h2 id={headingId}>
        {isMine ? (
          <>{joins ? 'When you start' : 'Before you leave'}</>
        ) : (
          <>
            <Link to={`/people/${employee.id}`}>{employee.name}</Link> {joins ? 'joins' : 'leaves'}
          </>
        )}
      </h2>
      <p className="muted" role="status">
        {done} of {tasks.length} done
      </p>
      <ul className="tasks">
        {tasks.map((task) => (
          <Task key={task.id} task={task} />
        ))}
      </ul>
    </section>
  );
}

function Task({ task }: { task: ChecklistTaskDetails }) {
  const today = useMe().today ?? '';
  const queryClient = useQueryClient();
  const id = useId();
  // What someone just did. It shows at once, and goes back if the API refuses it.
  const [asked, setAsked] = useState<boolean | null>(null);
  const tick = useMutation({
    mutationFn: (isDone: boolean) =>
      api(`/api/app/checklist-tasks/${task.id}/${isDone ? 'complete' : 'reopen'}`, {
        method: 'POST',
      }),
    // Also after an error. The whole checklist goes away when someone stays after all.
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: checklistsKey });
      await pageHasHeard();
      setAsked(null);
    },
  });
  const isDone = asked ?? task.completedAt !== null;
  return (
    <li>
      <label>
        <input
          type="checkbox"
          checked={isDone}
          disabled={!task.canUpdate}
          aria-describedby={id}
          aria-busy={asked !== null || undefined}
          onChange={() => {
            if (asked !== null) return;
            setAsked(!isDone);
            tick.mutate(!isDone);
          }}
        />
        <span>{task.title}</span>
      </label>
      <p className="tasks__about" id={id}>
        {task.completedAt && task.completedBy ? (
          <>
            Done by {task.completedBy.name}, <Moment at={task.completedAt} />
          </>
        ) : (
          <>
            For {assigneeLabels[task.assignee]}, by {formatDay(task.dueOn)}
            {task.dueOn < today && (
              <>
                {' '}
                <Badge tone="bad">Late</Badge>
              </>
            )}
          </>
        )}
      </p>
      {tick.isError && <ErrorMessage error={tick.error} />}
    </li>
  );
}
