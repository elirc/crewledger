import type { DepartmentNode } from '@crewledger/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { departmentsQuery, indented, outline } from '../org/departments';
import { api } from '../shared/api';
import { Field, SelectField, textOf } from '../shared/form';
import { FormDialog } from '../shared/FormDialog';
import { can, useMe } from '../shared/me';
import { Button, EmptyState, ErrorMessage, Loading } from '../shared/ui';
import { DepartmentsHeader } from './DepartmentsHeader';

type Change =
  | { kind: 'add' }
  | { kind: 'rename' | 'archive'; department: DepartmentNode }
  | { kind: 'move'; department: DepartmentNode };

export function DepartmentsPage() {
  const me = useMe();
  // Someone with the whole company can also use its top, which no HR partner looks after.
  const wholeCompany = can(me, 'org.update', 'company');
  const departments = useQuery(departmentsQuery);
  const [change, setChange] = useState<Change | null>(null);
  const tree = departments.data?.items ?? [];
  const canAdd = wholeCompany || outline(tree).some(({ department }) => department.canUpdate);

  return (
    <>
      <DepartmentsHeader>
        {canAdd && departments.data && (
          <Button onClick={() => setChange({ kind: 'add' })}>Add a department</Button>
        )}
      </DepartmentsHeader>
      {!wholeCompany && (
        <p className="muted">You can change what is inside the departments you look after.</p>
      )}
      {departments.isPending && <Loading />}
      {departments.isError && (
        <ErrorMessage error={departments.error} retry={() => void departments.refetch()} />
      )}
      {departments.data && tree.length === 0 && <EmptyState title="There are no departments yet" />}
      {tree.length > 0 && (
        <Level label="Departments" nodes={tree} parentAllows={wholeCompany} onChange={setChange} />
      )}
      {change && (
        <ChangeDialog
          change={change}
          tree={tree}
          wholeCompany={wholeCompany}
          onClose={() => setChange(null)}
        />
      )}
    </>
  );
}

function Level({
  label,
  nodes,
  parentAllows,
  onChange,
}: {
  label: string;
  nodes: DepartmentNode[];
  /** Moving or archiving a department changes its parent too, so that needs a yes as well. */
  parentAllows: boolean;
  onChange: (change: Change) => void;
}) {
  return (
    <ul className="tree" aria-label={label}>
      {nodes.map((department) => {
        const { id, name, code, canUpdate, children } = department;
        const action = (kind: 'rename' | 'move' | 'archive', text: string) => (
          <Button
            variant="quiet"
            aria-label={`${text} ${name}`}
            onClick={() => onChange({ kind, department })}
          >
            {text}
          </Button>
        );
        return (
          <li key={id}>
            <div className="tree__row">
              <div>
                <strong>{name}</strong> <span className="muted">{code}</span>
              </div>
              {canUpdate && (
                <div className="actions">
                  {action('rename', 'Rename')}
                  {parentAllows && action('move', 'Move')}
                  {parentAllows && children.length === 0 && action('archive', 'Archive')}
                </div>
              )}
            </div>
            {children.length > 0 && (
              <Level
                label={`Inside ${name}`}
                nodes={children}
                parentAllows={canUpdate}
                onChange={onChange}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

function ChangeDialog({
  change,
  tree,
  wholeCompany,
  onClose,
}: {
  change: Change;
  tree: DepartmentNode[];
  wholeCompany: boolean;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const send = async (path: string, method: 'POST' | 'PATCH', body?: unknown) => {
    await api(`/api/app/org/departments${path}`, { method, body });
    // The names are in the directory as well.
    await Promise.all(
      [['org'], ['employees']].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    );
  };

  if (change.kind === 'add') {
    return (
      <FormDialog
        title="Add a department"
        action="Add"
        onClose={onClose}
        save={(form) =>
          send('', 'POST', {
            name: textOf(form, 'name'),
            code: textOf(form, 'code'),
            parentId: textOf(form, 'parentId') || null,
          })
        }
      >
        <Field label="Name" name="name" maxLength={120} />
        <Field
          label="Code"
          name="code"
          maxLength={20}
          hint="Short, for reports and exports. It cannot be changed later."
        />
        <ParentField label="Inside" tree={tree} top={wholeCompany} />
      </FormDialog>
    );
  }

  const { department } = change;
  const { id, name } = department;
  if (change.kind === 'rename') {
    return (
      <FormDialog
        title={`Rename ${name}`}
        action="Rename"
        onClose={onClose}
        save={(form) => send(`/${id}`, 'PATCH', { name: textOf(form, 'name') })}
      >
        <Field label="Name" name="name" maxLength={120} defaultValue={name} />
      </FormDialog>
    );
  }
  if (change.kind === 'move') {
    return (
      <FormDialog
        title={`Move ${name}`}
        action="Move"
        onClose={onClose}
        save={(form) => send(`/${id}/move`, 'POST', { parentId: textOf(form, 'parentId') || null })}
      >
        <p>
          The departments inside it move along. The HR partners of the new place look after it from
          then on, and see what the people in it earn.
        </p>
        <ParentField label="New place" tree={tree} top={wholeCompany} moving={department} />
      </FormDialog>
    );
  }
  return (
    <FormDialog
      title={`Archive ${name}?`}
      action="Archive"
      danger
      onClose={onClose}
      save={() => send(`/${id}/archive`, 'POST')}
    >
      <p>
        Nobody can be put into it any more, and there is no way back yet. This only works when it is
        empty. People who worked in it before keep it in their history.
      </p>
    </FormDialog>
  );
}

/** Where a department can go: the places this person looks after, and never into itself. */
function ParentField({
  label,
  tree,
  top,
  moving,
}: {
  label: string;
  tree: DepartmentNode[];
  top: boolean;
  moving?: DepartmentNode;
}) {
  const inside = new Set(moving && outline([moving]).map(({ department }) => department.id));
  return (
    <SelectField label={label} name="parentId" defaultValue={moving?.parentId ?? undefined}>
      {top && <option value="">Top of the company</option>}
      {outline(tree)
        .filter(({ department }) => department.canUpdate && !inside.has(department.id))
        .map(({ department, depth }) => (
          <option key={department.id} value={department.id}>
            {indented(department.name, top ? depth + 1 : depth)}
          </option>
        ))}
    </SelectField>
  );
}
