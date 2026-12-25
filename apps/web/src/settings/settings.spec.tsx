import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { meAs, mockApi, renderRoute } from '../../test/render';

const none = { children: [], canUpdate: false };
const warehouse = { ...none, id: 'ware', parentId: 'ops', code: 'WARE', name: 'Warehouse' };
const delivery = { ...none, id: 'del', parentId: 'ops', code: 'DEL', name: 'Delivery' };
const operations = { ...none, id: 'ops', parentId: null, code: 'OPS', name: 'Operations' };
const finance = { ...none, id: 'fin', parentId: null, code: 'FIN', name: 'Finance' };

/** Operations with Delivery and Warehouse inside, and Finance beside it. */
const tree = (...editable: string[]) => {
  const mark = <T extends { id: string }>(node: T) => ({
    ...node,
    canUpdate: editable.includes(node.id),
  });
  const children = [mark(delivery), mark(warehouse)];
  return { items: [mark(finance), { ...mark(operations), children }] };
};
const everything = tree('fin', 'ops', 'del', 'ware');
const asAdmin = { 'GET /api/app/me': meAs('employee', 'company_admin') };
const asPartner = { 'GET /api/app/me': meAs('employee', 'hr_partner') };

const buttons = () =>
  screen.queryAllByRole('button').map((button) => button.getAttribute('aria-label'));
const optionsOf = (label: string) =>
  within(screen.getByLabelText(label))
    .getAllByRole('option')
    .map((option) => option.textContent?.trim());
const dialogIsGone = () =>
  waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

describe('the settings', () => {
  it('are in the navigation of the people who may use them', async () => {
    const links = async (...roles: Parameters<typeof meAs>) => {
      mockApi({ 'GET /api/app/me': meAs(...roles) });
      const view = renderRoute('/');
      const nav = await screen.findByRole('navigation', { name: 'Main' });
      const names = within(nav)
        .getAllByRole('link')
        .map((link) => link.textContent);
      view.unmount();
      return names.slice(5);
    };
    expect(await links('employee', 'company_admin')).toEqual([
      'Company',
      'Users',
      'Departments',
      'Audit log',
    ]);
    expect(await links('employee', 'hr_partner')).toEqual(['Departments']);
    expect(await links('employee', 'manager', 'payroll_admin')).toEqual([]);
  });

  it.each(['/settings/company', '/settings/users', '/settings/departments', '/settings/audit'])(
    'do not ask the API about %s for someone who may not use it',
    async (path) => {
      const calls = mockApi({});
      renderRoute(path);
      expect(await screen.findByText('You do not have access to this page')).toBeInTheDocument();
      expect(calls).toEqual([]);
    },
  );
});

describe('the departments', () => {
  it('can all be changed by a company admin, but only an empty one can be archived', async () => {
    mockApi({ ...asAdmin, 'GET /api/app/org/departments': everything });
    renderRoute('/settings/departments');
    const inside = await screen.findByRole('list', { name: 'Inside Operations' });
    expect(within(inside).getByText('Warehouse')).toBeInTheDocument();
    expect(buttons()).toEqual(
      expect.arrayContaining(['Rename Operations', 'Move Operations', 'Archive Warehouse']),
    );
    expect(buttons()).not.toContain('Archive Operations');
  });

  it('can be changed by an HR partner inside the ones they look after', async () => {
    mockApi({ ...asPartner, 'GET /api/app/org/departments': tree('ops', 'del', 'ware') });
    renderRoute('/settings/departments');
    await screen.findByText('Finance');
    expect(buttons()).toContain('Rename Operations');
    expect(buttons()).toContain('Move Warehouse');
    // Its place is up to whoever looks after the top.
    expect(buttons()).not.toContain('Move Operations');
    expect(buttons()).not.toContain('Rename Finance');

    await userEvent.click(screen.getByRole('button', { name: 'Add a department' }));
    expect(optionsOf('Inside')).toEqual(['Operations', 'Delivery', 'Warehouse']);
  });

  it('move to another place, or to the top, but not into themselves', async () => {
    const calls = mockApi({
      ...asAdmin,
      'GET /api/app/org/departments': everything,
      'POST /api/app/org/departments/ware/move': { ...warehouse, parentId: null },
    });
    renderRoute('/settings/departments');
    await userEvent.click(await screen.findByRole('button', { name: 'Move Operations' }));
    expect(optionsOf('New place')).toEqual(['Top of the company', 'Finance']);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Move Warehouse' }));
    const place = screen.getByLabelText('New place');
    expect(place).toHaveValue('ops');
    await userEvent.selectOptions(place, 'Top of the company');
    await userEvent.click(screen.getByRole('button', { name: 'Move' }));
    await dialogIsGone();
    expect(calls.find((call) => call.method === 'POST')).toMatchObject({
      path: '/api/app/org/departments/ware/move',
      body: { parentId: null },
    });
  });

  it('show the new name as soon as the dialog is gone', async () => {
    let name = 'Finance';
    mockApi({
      ...asAdmin,
      'GET /api/app/org/departments': () => ({
        status: 200,
        body: { items: [{ ...finance, name, canUpdate: true }] },
      }),
      'PATCH /api/app/org/departments/fin': ({ body }: { body: { name: string } }) => {
        name = body.name;
        return { status: 200, body: { ...finance, name } };
      },
    });
    renderRoute('/settings/departments');
    await userEvent.click(await screen.findByRole('button', { name: 'Rename Finance' }));
    const input = screen.getByLabelText('Name');
    await userEvent.clear(input);
    await userEvent.type(input, 'Money{Enter}');
    await dialogIsGone();
    expect(screen.getByText('Money')).toBeInTheDocument();
  });

  it('are gone from the tree when one was archived, and the focus is not lost', async () => {
    let items = everything.items;
    mockApi({
      ...asAdmin,
      'GET /api/app/org/departments': () => ({ status: 200, body: { items } }),
      'POST /api/app/org/departments/fin/archive': () => {
        items = items.filter((item) => item.id !== 'fin');
        return { status: 204 };
      },
    });
    renderRoute('/settings/departments');
    await userEvent.click(await screen.findByRole('button', { name: 'Archive Finance' }));
    await userEvent.click(screen.getByRole('button', { name: 'Archive' }));
    await dialogIsGone();
    expect(screen.queryByText('Finance')).not.toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveFocus();
  });

  it('stay when the API refuses to archive one, and the dialog says why', async () => {
    mockApi({
      ...asAdmin,
      'GET /api/app/org/departments': everything,
      'POST /api/app/org/departments/fin/archive': () => ({
        status: 409,
        body: { code: 'department_has_people', detail: 'Move the people in it first' },
      }),
    });
    renderRoute('/settings/departments');
    await userEvent.click(await screen.findByRole('button', { name: 'Archive Finance' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Archive Finance?' }));
    expect(dialog.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await userEvent.click(dialog.getByRole('button', { name: 'Archive' }));
    expect(await dialog.findByRole('alert')).toHaveTextContent('Move the people in it first');
  });
});

describe('the positions', () => {
  const positions = { items: [{ id: 'picker', code: 'P004', title: 'Picker' }] };

  it('are added by a company admin, who keeps what they typed when it is refused', async () => {
    const calls = mockApi({
      ...asAdmin,
      'GET /api/app/org/positions': positions,
      'POST /api/app/org/positions': () => ({
        status: 409,
        body: { code: 'code_taken', detail: 'This code already belongs to another position' },
      }),
    });
    renderRoute('/settings/departments/positions');
    await userEvent.click(await screen.findByRole('button', { name: 'Add a position' }));
    await userEvent.type(screen.getByLabelText('Title'), 'Driver');
    await userEvent.type(screen.getByLabelText('Code'), 'P004');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This code already belongs');
    expect(calls.at(-1)?.body).toEqual({ title: 'Driver', code: 'P004' });
    expect(screen.getByLabelText('Title')).toHaveValue('Driver');
  });

  it('can only be read by an HR partner', async () => {
    mockApi({ ...asPartner, 'GET /api/app/org/positions': positions });
    renderRoute('/settings/departments/positions');
    expect(await screen.findByRole('row', { name: /Picker/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Rename|Archive|Add/ })).not.toBeInTheDocument();
  });
});

describe('the users', () => {
  const sol = {
    id: 'sol',
    email: 'sol.marchetti@fernhill.example',
    displayName: 'Sol Marchetti',
    employeeId: 'e-sol',
    disabled: false,
    roles: ['hr_partner'],
    // The second one was archived, so the tree does not have it.
    hrDepartmentIds: ['ops', 'old'],
  };
  const { id, email, displayName } = meAs('employee').user;
  const petra = { ...sol, id, email, displayName, roles: ['company_admin'], hrDepartmentIds: [] };
  const table = {
    ...asAdmin,
    'GET /api/app/users': { items: [petra, sol], nextCursor: null },
    'GET /api/app/org/departments': everything,
  };
  const openSol = async () => {
    renderRoute('/settings/users');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Change the roles of Sol Marchetti' }),
    );
    return within(await screen.findByRole('group', { name: 'Looks after' }));
  };

  it('can change the roles of others, but not their own', async () => {
    mockApi(table);
    renderRoute('/settings/users');
    const mine = within(await screen.findByRole('row', { name: /Petra Vance/ }));
    expect(mine.queryByRole('button')).not.toBeInTheDocument();
    expect(mine.getByText('This is you')).toBeInTheDocument();
    const other = within(screen.getByRole('row', { name: /Sol Marchetti/ }));
    expect(other.getByText('HR partner')).toBeInTheDocument();
    expect(other.getByRole('button', { name: /Change the roles/ })).toBeInTheDocument();
  });

  it('get roles together with what the admin was looking at', async () => {
    const calls = mockApi({ ...table, 'PUT /api/app/users/sol/roles': sol });
    const places = await openSol();
    expect(places.getByRole('checkbox', { name: 'Operations' })).toBeChecked();
    expect(places.getByRole('checkbox', { name: /An archived department/ })).toBeChecked();
    await userEvent.click(places.getByRole('checkbox', { name: 'Finance' }));
    await userEvent.click(screen.getByRole('checkbox', { name: /Payroll admin/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await dialogIsGone();
    expect(calls.find((call) => call.method === 'PUT')?.body).toEqual({
      roles: ['hr_partner', 'payroll_admin'],
      hrDepartmentIds: ['fin', 'ops', 'old'],
      before: { roles: ['hr_partner'], hrDepartmentIds: ['ops', 'old'] },
    });
  });

  it('have no departments when they are not an HR partner', async () => {
    const calls = mockApi({ ...table, 'PUT /api/app/users/sol/roles': sol });
    await openSol();
    await userEvent.click(screen.getByRole('checkbox', { name: /HR partner/ }));
    expect(screen.queryByRole('group', { name: 'Looks after' })).not.toBeInTheDocument();
    expect(screen.getByText(/also takes away an archived department for good/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await dialogIsGone();
    expect(calls.find((call) => call.method === 'PUT')?.body).toMatchObject({
      roles: [],
      hrDepartmentIds: [],
    });
  });

  it('are shown as they are now when a colleague was faster', async () => {
    let current = sol;
    const bodies: unknown[] = [];
    mockApi({
      ...table,
      'GET /api/app/users': () => ({ status: 200, body: { items: [current], nextCursor: null } }),
      'PUT /api/app/users/sol/roles': ({ body }: { body: unknown }) => {
        bodies.push(body);
        if (bodies.length > 1) return { status: 200, body: current };
        current = { ...sol, roles: ['hr_partner', 'payroll_admin'], hrDepartmentIds: ['fin'] };
        return { status: 409, body: { code: 'roles_changed', detail: 'Someone was faster' } };
      },
    });
    await openSol();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Someone else has just changed');
    expect(screen.getByRole('checkbox', { name: /Payroll admin/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Finance' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Operations' })).not.toBeChecked();

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await dialogIsGone();
    expect(bodies[1]).toMatchObject({
      before: { roles: ['hr_partner', 'payroll_admin'], hrDepartmentIds: ['fin'] },
    });
  });

  it('keep the message of the API when their new roles do not load', async () => {
    let lists = 0;
    mockApi({
      ...table,
      'GET /api/app/users': () =>
        (lists += 1) === 1
          ? { status: 200, body: { items: [sol], nextCursor: null } }
          : { status: 400, body: { detail: 'Not now' } },
      'PUT /api/app/users/sol/roles': () => ({
        status: 409,
        body: { code: 'roles_changed', detail: 'Someone was faster' },
      }),
    });
    await openSol();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(await dialog.findByRole('alert')).toHaveTextContent('Someone was faster');
    expect(dialog.queryByText(/This is what they are now/)).not.toBeInTheDocument();
  });

  it('are found by a search that stays in the address', async () => {
    const calls = mockApi(table);
    const { router } = renderRoute('/settings/users?cursor=sol');
    await userEvent.type(await screen.findByLabelText('Name or email'), ' sol {Enter}');
    await waitFor(() => expect(router.state.location.search).toBe('?search=sol'));
    expect(screen.getByLabelText('Name or email')).toHaveFocus();
    await waitFor(() => expect(Object.fromEntries(calls.at(-1)!.query)).toEqual({ search: 'sol' }));
  });
});

describe('the company', () => {
  const company = {
    id: 'fernhill',
    slug: 'fernhill',
    name: 'Fernhill Foods',
    timeZone: 'America/Chicago',
    currency: 'USD',
    weekStartsOn: 1,
  };
  const calendars = {
    items: [
      { id: 'east', name: 'Eastmere', shared: true },
      { id: 'nor', name: 'Norvale', shared: true },
    ],
    choices: [
      { calendarId: 'nor', from: '2024-01-01' },
      { calendarId: 'east', from: '2026-10-01' },
      { calendarId: null, from: '2027-01-01' },
    ],
  };
  const table = {
    ...asAdmin,
    'GET /api/app/company': company,
    'GET /api/app/company/time-zones': { items: ['America/Chicago', 'Asia/Kolkata'] },
    'GET /api/app/holiday-calendars': calendars,
    'GET /api/app/holiday-calendars/east/holidays': {
      items: [{ day: '2025-03-14', name: 'Tide Day' }],
    },
  };

  it('saves only what was changed, and says so', async () => {
    const calls = mockApi({
      ...table,
      'PATCH /api/app/company': { ...company, timeZone: 'Asia/Kolkata' },
    });
    renderRoute('/settings/company');
    await screen.findByRole('option', { name: 'Asia/Kolkata' });
    await userEvent.selectOptions(screen.getByLabelText('Time zone'), 'Asia/Kolkata');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    expect(calls.find((call) => call.method === 'PATCH')?.body).toEqual({
      timeZone: 'Asia/Kolkata',
    });
    expect(screen.getByLabelText('Time zone')).toHaveValue('Asia/Kolkata');
  });

  it('never sends back what a colleague has changed in the meantime', async () => {
    let saved = company;
    const calls = mockApi({
      ...table,
      'PATCH /api/app/company': ({ body }: { body: object }) => {
        // Someone else has chosen Asia/Kolkata since this page was opened.
        saved = { ...saved, timeZone: 'Asia/Kolkata', ...body };
        return { status: 200, body: saved };
      },
    });
    renderRoute('/settings/company');
    const name = await screen.findByLabelText('Name');
    await screen.findByRole('option', { name: 'Asia/Kolkata' });
    // Trying out another one and going back is not a change.
    await userEvent.selectOptions(screen.getByLabelText('Time zone'), 'Asia/Kolkata');
    await userEvent.selectOptions(screen.getByLabelText('Time zone'), 'America/Chicago');
    for (const letter of ['x', 'y']) {
      await userEvent.type(name, letter);
      expect(screen.queryByText('Saved')).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Save' }));
      expect(await screen.findByText('Saved')).toBeInTheDocument();
      expect(screen.getByLabelText('Time zone')).toHaveValue('Asia/Kolkata');
    }
    const sent = calls.filter((call) => call.method === 'PATCH').map((call) => call.body);
    expect(sent).toEqual([{ name: 'Fernhill Foodsx' }, { name: 'Fernhill Foodsxy' }]);
  });

  it('keeps what someone changed while the rest was being saved', async () => {
    const calls = mockApi({
      ...table,
      'PATCH /api/app/company': ({ body }: { body: object }) => ({
        status: 200,
        body: { ...company, ...body },
      }),
    });
    let finish = () => {};
    const slow = new Promise<void>((resolve) => (finish = resolve));
    const answer = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      if (init?.method === 'PATCH') await slow;
      return answer(input, init);
    };
    renderRoute('/settings/company');
    await userEvent.type(await screen.findByLabelText('Name'), 'x');
    const save = screen.getByRole('button', { name: 'Save' });
    await userEvent.click(save);
    await userEvent.selectOptions(screen.getByLabelText('Weeks start on'), 'Sunday');
    finish();
    await waitFor(() => expect(save).not.toHaveAttribute('aria-busy'));
    expect(screen.queryByText('Saved')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Weeks start on')).toHaveValue('7');
    await userEvent.click(save);
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    const sent = calls.filter((call) => call.method === 'PATCH').map((call) => call.body);
    expect(sent).toEqual([{ name: 'Fernhill Foodsx' }, { weekStartsOn: 7 }]);
  });

  it('keeps its time zone when the others do not load', async () => {
    mockApi({
      ...table,
      'GET /api/app/company/time-zones': () => ({ status: 400, body: { detail: 'Not now' } }),
    });
    renderRoute('/settings/company');
    const zone = await screen.findByLabelText('Time zone');
    await waitFor(() => expect(zone).toHaveAccessibleDescription(/did not load/));
    expect(zone).toHaveValue('America/Chicago');
  });

  it('shows which calendar is in use today', async () => {
    mockApi(table);
    renderRoute('/settings/company');
    const row = async (name: RegExp) => (await screen.findByRole('row', { name })).textContent;
    expect(await row(/Norvale/)).toBe('Norvale1 Jan 2024Over');
    expect(await row(/Eastmere/)).toBe('Eastmere1 Oct 2026In use');
    expect(await row(/No calendar/)).toBe('No calendar1 Jan 2027Planned');
  });

  it('shows which choices a new one takes the place of, before it is sent', async () => {
    const calls = mockApi({
      ...table,
      'PUT /api/app/company/holiday-calendar': { choices: calendars.choices },
    });
    renderRoute('/settings/company');
    await userEvent.click(await screen.findByRole('button', { name: 'Choose a calendar' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Choose a holiday calendar' }));
    expect(dialog.queryByText(/takes the place of/)).not.toBeInTheDocument();
    await userEvent.type(dialog.getByLabelText('First day'), '2025-01-01');
    expect(dialog.getByText(/Eastmere from 1 Oct 2026, which has started/)).toBeInTheDocument();
    expect(dialog.getByText('No calendar from 1 Jan 2027')).toBeInTheDocument();
    expect(dialog.queryByText(/Norvale from/)).not.toBeInTheDocument();
    expect(dialog.getByText(/This day is in the past/)).toBeInTheDocument();
    expect(await dialog.findByText('Public holidays in 2025: 1')).toBeInTheDocument();
    expect(calls.at(-1)?.query.get('to')).toBe('2026-01-01');

    await userEvent.click(dialog.getByRole('button', { name: 'Choose' }));
    await dialogIsGone();
    expect(calls.find((call) => call.method === 'PUT')?.body).toEqual({
      calendarId: 'east',
      from: '2025-01-01',
    });
  });
});
