import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { meAs, mockApi, renderRoute } from '../../test/render';

// `meAs` signs in as Petra, so here she is the one who decides.
const me = { id: 'user-petra', name: 'Petra Vance' };
const luis = { id: 'user-luis', name: 'Luis Amado' };
const hana = { id: 'user-hana', name: 'Hana Brook' };
const dele = { id: 'user-dele', name: 'Dele Osei' };

const waiting = {
  id: 'step-1',
  kind: 'line_manager',
  status: 'waiting',
  assignee: me as typeof me | null,
  escalatedFrom: null as typeof me | null,
  dueAt: null as string | null,
  decidedAt: null as string | null,
  decidedBy: null as typeof me | null,
  comment: null as string | null | undefined,
};
const summary = 'Time off for Luis Amado, 19 Oct 2026 to 23 Oct 2026';
const request = {
  id: 'request-1',
  subjectType: 'leave_request',
  subjectId: 'leave-1',
  summary: 'Time off for Luis Amado, 2026-10-19 to 2026-10-23',
  link: '/leave/requests/leave-1',
  status: 'waiting',
  requestedBy: luis,
  requestedAt: '2026-10-05T15:15:00.000Z',
  steps: [waiting],
  stepId: 'step-1' as string | null,
  onBehalfOf: null as typeof me | null,
};
const page = (...items: object[]) => ({ items, nextCursor: null as string | null });
const list = 'GET /api/app/approvals';
const decide = 'POST /api/app/approvals/step-1/decide';
const refuse = (status: number, body: object) => () => ({ status, body });

const main = () => within(screen.getByRole('main'));
const dialogIsGone = () =>
  waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

describe('the count in the navigation', () => {
  const link = async () =>
    within(await screen.findByRole('navigation', { name: 'Main' })).getByRole('link', {
      name: /^Approvals/,
    });

  it('says how much waits, and that there is more', async () => {
    mockApi({ [list]: { ...page(request, { ...request, stepId: 'step-2' }), nextCursor: 'b' } });
    renderRoute('/');
    await screen.findByText('waiting for you');
    expect(await link()).toHaveAccessibleName('Approvals 2+ waiting for you');
  });

  it('is not there when nothing waits', async () => {
    mockApi({});
    renderRoute('/approvals');
    expect(await screen.findByRole('heading', { name: 'Nothing waits for you' })).toBeVisible();
    expect(await link()).toHaveAccessibleName('Approvals');
  });

  it('is not asked for when somebody does not work here any more', async () => {
    const calls = mockApi({ 'GET /api/app/me': meAs('former_employee'), [list]: page(request) });
    renderRoute('/approvals');
    expect(await screen.findByText('You do not have access to this page')).toBeInTheDocument();
    expect(calls.map((call) => call.path)).not.toContain('/api/app/approvals');
  });
});

describe('what waits for someone', () => {
  it('can be approved, and is gone after that', async () => {
    let items = [request];
    const calls = mockApi({
      [list]: () => ({ status: 200, body: page(...items) }),
      [decide]: () => {
        items = [];
        return { status: 204 };
      },
    });
    renderRoute('/approvals');
    expect(await screen.findByRole('link', { name: summary })).toHaveAttribute(
      'href',
      '/leave/requests/leave-1',
    );
    expect(screen.getByText('5 Oct 2026, 10:15')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: `Approve: ${summary}` }));
    const comment = screen.getByLabelText('Comment, if you have one');
    expect(comment).toHaveFocus();
    expect(comment).toHaveAccessibleDescription(/^Luis Amado can read it/);
    await userEvent.type(comment, 'Enjoy it');
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByText('Nothing waits for you')).toBeInTheDocument();
    await dialogIsGone();
    expect(calls.find((call) => call.method === 'POST')?.body).toEqual({
      decision: 'approve',
      comment: 'Enjoy it',
    });
    expect(screen.queryByText('waiting for you')).not.toBeInTheDocument();
  });

  it('needs a reason to be rejected', async () => {
    const calls = mockApi({
      [list]: page(request),
      [decide]: refuse(422, {
        detail: 'Some fields need attention',
        errors: [{ path: 'comment', message: 'Say why you reject it' }],
      }),
    });
    renderRoute('/approvals');
    await userEvent.click(await screen.findByRole('button', { name: `Reject: ${summary}` }));
    await userEvent.click(screen.getByRole('button', { name: 'Reject' }));
    await screen.findByRole('alert');
    expect(screen.getByLabelText('Why you reject it')).toHaveAccessibleDescription(
      /Say why you reject it$/,
    );
    expect(calls.find((call) => call.method === 'POST')?.body).toMatchObject({
      decision: 'reject',
    });
  });

  it('says so when someone else was faster, and shows what is left', async () => {
    let items = [request];
    mockApi({
      [list]: () => ({ status: 200, body: page(...items) }),
      [decide]: () => {
        items = [];
        return {
          status: 409,
          body: { code: 'step_not_waiting', detail: 'This has been decided already' },
        };
      },
    });
    renderRoute('/approvals');
    await userEvent.click(await screen.findByRole('button', { name: `Approve: ${summary}` }));
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This has been decided already');
    expect(main().queryByRole('link', { name: summary })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('Nothing waits for you')).toBeInTheDocument();
  });

  it('goes back to the first page after the last one on a later page', async () => {
    let later = [request];
    const earlier = { ...request, id: 'request-0', stepId: 'step-0' };
    mockApi({
      [list]: ({ query }: { query: URLSearchParams }) => ({
        status: 200,
        body: query.has('cursor') ? page(...later) : { ...page(earlier), nextCursor: 'step-0' },
      }),
      [decide]: () => {
        later = [];
        return { status: 204 };
      },
    });
    const { router } = renderRoute('/approvals?cursor=step-0');
    await userEvent.click(await screen.findByRole('button', { name: `Approve: ${summary}` }));
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await dialogIsGone();
    expect(router.state.location.search).toBe('');
    expect(await main().findByRole('link', { name: summary })).toBeInTheDocument();
    expect(screen.queryByText('Nothing waits for you')).not.toBeInTheDocument();
  });

  it('says for whom it is, until when, and what the others said', async () => {
    const first = {
      ...waiting,
      id: 'step-0',
      status: 'approved',
      assignee: dele,
      decidedBy: dele,
      decidedAt: '2026-10-06T14:00:00.000Z',
      comment: 'We can do without him',
    };
    const second = { ...waiting, assignee: hana, dueAt: '2026-10-12T20:00:00.000Z' };
    mockApi({ [list]: page({ ...request, steps: [first, second], onBehalfOf: hana }) });
    renderRoute('/approvals');
    expect(await screen.findByText('for Hana Brook')).toBeInTheDocument();
    expect(screen.getByText('12 Oct 2026, 15:00')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: `Reject: ${summary}` }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('You decide this for Hana Brook.')).toBeInTheDocument();
    expect(dialog.getByText('We can do without him')).toBeInTheDocument();
    expect(dialog.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Approved by Dele Osei, 6 Oct 2026, 09:00We can do without him',
      'Waits for Hana Brook until 12 Oct 2026, 15:00, and then for someone else',
    ]);
  });
});

describe('the other lists', () => {
  const linesOf = async (path: string, steps: object[]) => {
    const calls = mockApi({
      [list]: ({ query }: { query: URLSearchParams }) => ({
        status: 200,
        body: query.get('box') === 'waiting' ? page() : page({ ...request, steps, stepId: null }),
      }),
    });
    renderRoute(path);
    await screen.findByRole('link', { name: summary });
    const items = main().getAllByRole('listitem');
    return { calls, lines: items.map((item) => item.textContent) };
  };

  it('show who decided, who is next and who is not needed', async () => {
    const { calls, lines } = await linesOf('/approvals/sent', [
      {
        ...waiting,
        id: 'a',
        status: 'approved',
        assignee: hana,
        decidedBy: dele,
        decidedAt: '2026-10-06T14:00:00.000Z',
      },
      { ...waiting, id: 'b', assignee: dele, escalatedFrom: hana },
      { ...waiting, id: 'c', status: 'upcoming', kind: 'hr_partner', assignee: null },
      { ...waiting, id: 'd', status: 'skipped', kind: 'payroll_admin', assignee: null },
    ]);
    expect(lines).toEqual([
      'Approved by Dele Osei for Hana Brook, 6 Oct 2026, 09:00',
      'Waits for Dele Osei, because Hana Brook did not answer in time',
      'HR is next',
      'Payroll does not have to decide any more',
    ]);
    expect(calls.map((call) => call.query.get('box'))).toContain('sent');
    expect(screen.queryByRole('button', { name: /^Approve/ })).not.toBeInTheDocument();
  });

  it('leave out a comment that the reader does not get', async () => {
    const { lines } = await linesOf('/approvals/done', [
      {
        ...waiting,
        status: 'rejected',
        decidedBy: dele,
        decidedAt: '2026-10-06T14:00:00.000Z',
        comment: undefined,
      },
    ]);
    expect(lines).toEqual(['Rejected by Dele Osei for Petra Vance, 6 Oct 2026, 09:00']);
  });
});

describe('stand-ins', () => {
  const delegations = 'GET /api/app/approval-delegations';
  const given = {
    id: 'given',
    delegator: me,
    delegate: dele,
    from: '2026-10-12',
    to: '2026-10-17',
    subjectType: 'leave_request',
  };
  const received = { ...given, id: 'received', delegator: hana, delegate: me, subjectType: null };
  const rowOf = async (table: string) => {
    const rows = within(await screen.findByRole('table', { name: table })).getAllByRole('row');
    return within(rows[1]!)
      .getAllByRole('cell')
      .map((cell) => cell.textContent);
  };

  it('are shown with the last day that counts', async () => {
    mockApi({ [delegations]: { items: [given, received] } });
    renderRoute('/approvals/stand-ins');
    expect(await rowOf('Who decides for you')).toEqual([
      '12 Oct 2026',
      '16 Oct 2026',
      'Time off',
      'End it',
    ]);
    expect(await rowOf('Whom you decide for')).toEqual([
      '12 Oct 2026',
      '16 Oct 2026',
      'Everything',
    ]);
  });

  it('are chosen with the last day, and the API gets the day after it', async () => {
    const colleague = { id: 'dele', firstName: 'Dele', lastName: 'Osei', status: 'active' };
    let items: object[] = [];
    const calls = mockApi({
      [delegations]: () => ({ status: 200, body: { items } }),
      'GET /api/app/employees': page({ ...colleague, positionTitle: 'Delivery lead' }),
      'POST /api/app/approval-delegations': () => {
        items = [given];
        return { status: 201, body: given };
      },
    });
    renderRoute('/approvals/stand-ins');
    await userEvent.click(await screen.findByRole('button', { name: 'Add a stand-in' }));
    const add = screen.getByRole('button', { name: 'Add' });
    await userEvent.click(add);
    expect(screen.getByRole('searchbox')).toHaveAccessibleDescription(/Choose a colleague$/);
    expect(screen.getByLabelText('Last day')).toHaveAccessibleDescription('Choose the last day');

    await userEvent.type(screen.getByRole('searchbox'), 'osei');
    await userEvent.click(await screen.findByRole('radio', { name: 'Dele Osei, Delivery lead' }));
    fireEvent.change(screen.getByLabelText('Last day'), { target: { value: '2026-10-08' } });
    await userEvent.click(add);
    expect(screen.getByLabelText('Last day')).toHaveAccessibleDescription(
      'Choose the first day or a later one',
    );
    expect(calls.some((call) => call.method === 'POST')).toBe(false);

    fireEvent.change(screen.getByLabelText('Last day'), { target: { value: '2026-10-16' } });
    const kind = screen.getByLabelText('For');
    expect(within(kind).queryByRole('option', { name: 'Payroll' })).not.toBeInTheDocument();
    await userEvent.selectOptions(kind, 'Time off');
    await userEvent.click(add);
    await dialogIsGone();
    expect(calls.find((call) => call.method === 'POST')?.body).toEqual({
      employeeId: 'dele',
      from: '2026-10-09',
      to: '2026-10-17',
      subjectType: 'leave_request',
    });
    expect(screen.getByRole('table', { name: 'Who decides for you' })).toBeInTheDocument();
  });

  it('can be for payroll when the reader approves payroll runs', async () => {
    mockApi({
      'GET /api/app/me': meAs('employee', 'payroll_admin'),
      [delegations]: { items: [] },
    });
    renderRoute('/approvals/stand-ins');
    expect(await screen.findByText(/it has to be another payroll admin/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add a stand-in' }));
    const kind = within(screen.getByLabelText('For'));
    expect(kind.getByRole('option', { name: 'Payroll' })).toBeInTheDocument();
  });

  it('can be ended by the person who chose them', async () => {
    let items: object[] = [given];
    const calls = mockApi({
      [delegations]: () => ({ status: 200, body: { items } }),
      'DELETE /api/app/approval-delegations/given': () => {
        items = [];
        return { status: 204 };
      },
    });
    renderRoute('/approvals/stand-ins');
    const end = await screen.findByRole('button', {
      name: 'End it for Dele Osei, from 12 Oct 2026',
    });
    await userEvent.click(end);
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: 'End it' }));
    await dialogIsGone();
    expect(calls.some((call) => call.method === 'DELETE')).toBe(true);
    expect(screen.getAllByText('Nobody at the moment.')).toHaveLength(2);
  });
});
