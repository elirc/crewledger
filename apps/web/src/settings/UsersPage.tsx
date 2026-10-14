import type { AssignRoles, CompanyUser, Page } from '@crewledger/contracts';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { departmentsQuery, outline } from '../org/departments';
import { api, ApiError } from '../shared/api';
import { CheckboxGroup } from '../shared/CheckboxGroup';
import { DataTable, Pager, type Column } from '../shared/DataTable';
import { useFilters } from '../shared/filters';
import { Form, SearchField, textOf } from '../shared/form';
import { FormDialog } from '../shared/FormDialog';
import { can, useMe } from '../shared/me';
import {
  Badge,
  Button,
  EmailAddress,
  EmptyState,
  ErrorMessage,
  Loading,
  PageHeader,
} from '../shared/ui';

type AssignedRole = CompanyUser['roles'][number];

const roles: { value: AssignedRole; label: string; hint: string }[] = [
  {
    value: 'hr_partner',
    label: 'HR partner',
    hint: 'Keeps the records of the people in some departments, and sees their pay.',
  },
  {
    value: 'payroll_admin',
    label: 'Payroll admin',
    hint: 'Runs payroll, and sees what everyone earns.',
  },
  {
    value: 'company_admin',
    label: 'Company admin',
    hint: 'Sets up the company and hands out roles. Does not see what anyone earns.',
  },
];
const roleLabels = Object.fromEntries(roles.map(({ value, label }) => [value, label]));

interface Editing {
  user: CompanyUser;
  /** The dialog was open already, and is showing what a colleague has just saved. */
  changedMeanwhile?: boolean;
}

export function UsersPage() {
  const me = useMe();
  const { filters, setFilters, cursor } = useFilters({ search: '' });
  const users = useQuery({
    queryKey: ['users', filters, cursor],
    queryFn: ({ signal }) =>
      api<Page<CompanyUser>>('/api/app/users', { query: { ...filters, cursor }, signal }),
    placeholderData: keepPreviousData,
  });
  const [editing, setEditing] = useState<Editing | null>(null);
  const reload = async (id: string) => {
    const { data, isSuccess } = await users.refetch();
    const user = data?.items.find((item) => item.id === id);
    // Without the new roles, the dialog stays as it is and shows what the API said.
    if (isSuccess && user) setEditing({ user, changedMeanwhile: true });
  };

  const columns: Column<CompanyUser>[] = [
    { header: 'Name', render: (user) => user.displayName },
    { header: 'Email', render: (user) => <EmailAddress>{user.email}</EmailAddress> },
    {
      header: 'Extra roles',
      render: (user) =>
        (user.roles.length > 0 || user.disabled) && (
          <span className="badges">
            {user.roles.map((role) => (
              <Badge key={role}>{roleLabels[role]}</Badge>
            ))}
            {user.disabled && <Badge tone="bad">Account closed</Badge>}
          </span>
        ),
    },
  ];
  if (can(me, 'user.assign_role')) {
    columns.push({
      header: 'Change',
      isAction: true,
      render: (user) =>
        // Nobody changes their own roles, whoever they are. See docs/permissions.md.
        user.id === me.user.id ? (
          <span className="muted">This is you</span>
        ) : (
          <Button
            variant="secondary"
            aria-label={`Change the roles of ${user.displayName}`}
            onClick={() => setEditing({ user })}
          >
            Change roles
          </Button>
        ),
    });
  }

  return (
    <>
      <PageHeader
        title="Users"
        lead="Everyone who can sign in. Being an employee or a manager comes from the records, so only the other roles are here."
      />
      <Form
        className="filters"
        role="search"
        onSubmit={(form) => setFilters({ search: textOf(form, 'search').trim() })}
      >
        <SearchField label="Name or email" name="search" value={filters.search} />
        <Button type="submit">Search</Button>
      </Form>
      {users.isPending && <Loading />}
      {users.isError && <ErrorMessage error={users.error} retry={() => void users.refetch()} />}
      {users.data?.items.length === 0 && (
        <EmptyState title="Nobody matches">
          <p>Try part of a name or of an address.</p>
        </EmptyState>
      )}
      {users.data && users.data.items.length > 0 && (
        <DataTable
          label="Users"
          columns={columns}
          rows={users.data.items}
          rowKey={(user) => user.id}
        />
      )}
      <Pager label="Pages of users" nextCursor={users.data?.nextCursor ?? null} />
      {editing && (
        <RolesDialog
          // Starts again with what is true now, after someone else was faster.
          key={JSON.stringify([editing.user.roles, editing.user.hrDepartmentIds])}
          {...editing}
          onOutdated={() => reload(editing.user.id)}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

function RolesDialog({
  user,
  changedMeanwhile,
  onOutdated,
  onClose,
}: Editing & { onOutdated: () => Promise<void>; onClose: () => void }) {
  const queryClient = useQueryClient();
  const departments = useQuery(departmentsQuery);
  const [isPartner, setIsPartner] = useState(user.roles.includes('hr_partner'));

  const save = async (form: FormData) => {
    const body = {
      roles: form.getAll('roles') as AssignedRole[],
      hrDepartmentIds: form.getAll('hrDepartmentIds') as string[],
      // What this dialog was opened with. The API refuses if someone else was faster.
      before: { roles: user.roles, hrDepartmentIds: user.hrDepartmentIds },
    } satisfies AssignRoles;
    try {
      await api<CompanyUser>(`/api/app/users/${user.id}/roles`, { method: 'PUT', body });
    } catch (error) {
      if (error instanceof ApiError && error.code === 'roles_changed') await onOutdated();
      throw error;
    }
    await queryClient.invalidateQueries({ queryKey: ['users'] });
  };

  const known = outline(departments.data?.items ?? []).map(({ department, depth }) => ({
    value: department.id,
    label: department.name,
    depth,
  }));
  // An HR partner keeps a department that was archived. If it were not here, saving anything
  // else would take it away.
  const archived = user.hrDepartmentIds
    .filter((id) => !known.some(({ value }) => value === id))
    .map((value) => ({
      value,
      label: 'An archived department',
      hint: 'Once you take it away, nobody can give it back.',
    }));

  return (
    <FormDialog title={`Roles of ${user.displayName}`} action="Save" save={save} onClose={onClose}>
      {changedMeanwhile && (
        <p className="notice" role="alert">
          Someone else has just changed these roles, so yours were not saved. This is what they are
          now.
        </p>
      )}
      <CheckboxGroup
        legend="Roles"
        name="roles"
        options={roles}
        defaultValue={user.roles}
        onChange={(role, checked) => role === 'hr_partner' && setIsPartner(checked)}
      />
      {!isPartner && departments.data && archived.length > 0 && (
        <p className="notice">
          This also takes away{' '}
          {archived.length === 1 ? 'an archived department' : 'archived departments'} for good.
          Nobody can give that back.
        </p>
      )}
      {isPartner && departments.isPending && <Loading label="Loading the departments" />}
      {isPartner && departments.isError && (
        <ErrorMessage error={departments.error} retry={() => void departments.refetch()} />
      )}
      {isPartner && departments.data && (
        <CheckboxGroup
          legend="Looks after"
          name="hrDepartmentIds"
          hint="What is inside a department is included."
          options={[...known, ...archived]}
          defaultValue={user.hrDepartmentIds}
        />
      )}
    </FormDialog>
  );
}
