import type { Position, PositionList } from '@crewledger/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../shared/api';
import { DataTable, type Column } from '../shared/DataTable';
import { Field, textOf } from '../shared/form';
import { FormDialog } from '../shared/FormDialog';
import { can, useMe } from '../shared/me';
import { Button, EmptyState, ErrorMessage, Loading } from '../shared/ui';
import { DepartmentsHeader } from './DepartmentsHeader';

type Change = { kind: 'add' } | { kind: 'rename' | 'archive'; position: Position };

export function PositionsPage() {
  const me = useMe();
  // All departments share them, so looking after some of the departments is not enough.
  const canChange = can(me, 'org.update', 'company');
  const positions = useQuery({
    queryKey: ['org', 'positions'],
    queryFn: ({ signal }) => api<PositionList>('/api/app/org/positions', { signal }),
  });
  const [change, setChange] = useState<Change | null>(null);

  const columns: Column<Position>[] = [
    { header: 'Title', render: (position) => position.title },
    { header: 'Code', render: (position) => position.code },
  ];
  if (canChange) {
    columns.push({
      header: 'Change',
      isAction: true,
      render: (position) => (
        <div className="actions">
          <Button
            variant="quiet"
            aria-label={`Rename ${position.title}`}
            onClick={() => setChange({ kind: 'rename', position })}
          >
            Rename
          </Button>
          <Button
            variant="quiet"
            aria-label={`Archive ${position.title}`}
            onClick={() => setChange({ kind: 'archive', position })}
          >
            Archive
          </Button>
        </div>
      ),
    });
  }

  return (
    <>
      <DepartmentsHeader>
        {canChange && <Button onClick={() => setChange({ kind: 'add' })}>Add a position</Button>}
      </DepartmentsHeader>
      {!canChange && (
        <p className="muted">
          Every department uses these, so only a company admin can change them.
        </p>
      )}
      {positions.isPending && <Loading />}
      {positions.isError && (
        <ErrorMessage error={positions.error} retry={() => void positions.refetch()} />
      )}
      {positions.data?.items.length === 0 && <EmptyState title="There are no positions yet" />}
      {positions.data && positions.data.items.length > 0 && (
        <DataTable
          label="Positions"
          columns={columns}
          rows={positions.data.items}
          rowKey={(position) => position.id}
        />
      )}
      {change && <ChangeDialog change={change} onClose={() => setChange(null)} />}
    </>
  );
}

function ChangeDialog({ change, onClose }: { change: Change; onClose: () => void }) {
  const queryClient = useQueryClient();
  const send = async (path: string, method: 'POST' | 'PATCH', body?: unknown) => {
    await api(`/api/app/org/positions${path}`, { method, body });
    // The titles are in the directory and in the org chart as well.
    await Promise.all(
      [['org'], ['employees']].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    );
  };

  if (change.kind === 'add') {
    return (
      <FormDialog
        title="Add a position"
        action="Add"
        onClose={onClose}
        save={(form) =>
          send('', 'POST', { title: textOf(form, 'title'), code: textOf(form, 'code') })
        }
      >
        <Field label="Title" name="title" maxLength={120} />
        <Field
          label="Code"
          name="code"
          maxLength={20}
          hint="Short, for reports and exports. It cannot be changed later."
        />
      </FormDialog>
    );
  }
  const { id, title } = change.position;
  if (change.kind === 'rename') {
    return (
      <FormDialog
        title={`Rename ${title}`}
        action="Rename"
        onClose={onClose}
        save={(form) => send(`/${id}`, 'PATCH', { title: textOf(form, 'title') })}
      >
        <Field label="Title" name="title" maxLength={120} defaultValue={title} />
      </FormDialog>
    );
  }
  return (
    <FormDialog
      title={`Archive ${title}?`}
      action="Archive"
      danger
      onClose={onClose}
      save={() => send(`/${id}/archive`, 'POST')}
    >
      <p>
        The people who have it keep it. Nobody else can get it any more, and there is no way back
        yet.
      </p>
    </FormDialog>
  );
}
