import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { asOfToday, lookedAfter, profile, profileOf } from '../../test/people';
import { meAs, mockApi, renderRoute } from '../../test/render';

const sol = { id: 'user-sol', name: 'Sol Marchetti' };

describe('documents', () => {
  const list = 'GET /api/app/employees/petra/documents';
  const contract = {
    id: 'doc-1',
    employeeId: 'petra',
    kind: 'contract',
    aboutPay: true,
    fileName: 'contract.pdf',
    mediaType: 'application/pdf',
    sizeBytes: 184_320,
    uploadedAt: '2026-10-05T15:15:00.000Z',
    uploadedBy: sol,
  };
  const documentsOf = (items: object[], canUpload = true, canUploadAboutPay = true) => ({
    items,
    canUpload,
    canUploadAboutPay,
  });
  const mine = { ...profile, isSelf: true, canUpdateContact: true };

  it('are not a tab for a colleague', async () => {
    mockApi(profileOf(profile));
    renderRoute('/people/petra');
    await screen.findByText('On 9 Oct 2026:');
    expect(screen.queryByRole('link', { name: 'Documents' })).not.toBeInTheDocument();
  });

  it('can be downloaded by the person they are about', async () => {
    mockApi({ ...profileOf(mine), [list]: documentsOf([contract]) });
    renderRoute('/people/petra');
    await userEvent.click(await screen.findByRole('link', { name: 'Documents' }));
    const file = await screen.findByRole('link', { name: 'contract.pdf' });
    expect(file).toHaveAttribute('href', '/api/app/documents/doc-1/download');
    expect(file).toHaveAttribute('download');
    const cells = screen.getAllByRole('cell').map((cell) => cell.textContent);
    expect(cells).toEqual(['ContractAbout pay', '185 KB', '5 Oct 2026, 10:15', 'Sol Marchetti']);
    expect(screen.queryByText(/audit log/)).not.toBeInTheDocument();
  });

  it('stay a tab for someone who has left', async () => {
    mockApi({
      'GET /api/app/me': meAs('former_employee'),
      ...profileOf(
        { ...mine, canUpdateContact: false },
        { ...asOfToday, job: null, manager: null },
      ),
      [list]: documentsOf([], false, false),
    });
    renderRoute('/people/petra/documents');
    expect(await screen.findByText('No documents yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Documents' })).toBeInTheDocument();
  });

  it('say so when the ones about pay are left out', async () => {
    mockApi({ ...profileOf(lookedAfter), [list]: documentsOf([], true, false) });
    const view = renderRoute('/people/petra/documents');
    expect(await screen.findByText(/^You cannot see what Petra earns/)).toBeInTheDocument();
    expect(screen.getByText('No other documents yet')).toBeInTheDocument();
    view.unmount();

    mockApi({ ...profileOf(lookedAfter), [list]: documentsOf([]) });
    renderRoute('/people/petra/documents');
    expect(
      await screen.findByText(/^When you open a copy of an ID or a document about pay/),
    ).toBeInTheDocument();
  });
});

describe('checklists', () => {
  const list = 'GET /api/app/checklists';
  const task = {
    id: 'task-1',
    title: 'File the signed contract',
    assignee: 'hr',
    dueOn: '2026-10-05',
    completedAt: null as string | null,
    completedBy: null as typeof sol | null,
    canUpdate: true,
  };
  const others = [
    { ...task, id: 'task-2', title: 'Create a laptop login', assignee: 'it', dueOn: '2026-10-09' },
    { ...task, id: 'task-3', title: 'Read the safety rules', canUpdate: false },
  ];
  const checklist = {
    id: 'list-1',
    kind: 'onboarding',
    employee: { id: 'rowan', name: 'Rowan Pike' },
    createdAt: '2026-10-01T15:00:00.000Z',
    tasks: [task, ...others],
  };
  const page = (...items: object[]) => ({ items, nextCursor: null });
  const asPartner = { 'GET /api/app/me': meAs('employee', 'hr_partner') };
  const box = (name: string) => screen.findByRole('checkbox', { name });

  it('can be ticked off, and opened again', async () => {
    let current = task;
    const answer = () => ({
      status: 200,
      body: page({ ...checklist, tasks: [current, ...others] }),
    });
    const calls = mockApi({
      ...asPartner,
      [list]: answer,
      'POST /api/app/checklist-tasks/task-1/complete': () => {
        current = { ...task, completedAt: '2026-10-09T14:00:00.000Z', completedBy: sol };
        return { status: 200, body: {} };
      },
      'POST /api/app/checklist-tasks/task-1/reopen': () => {
        current = task;
        return { status: 200, body: {} };
      },
    });
    renderRoute('/checklists/people');
    const contract = await box('File the signed contract');
    expect(screen.getByRole('heading', { name: 'Rowan Pike joins' })).toBeInTheDocument();
    expect(contract).toHaveAccessibleDescription('For HR, by 5 Oct 2026 Late');
    expect(await box('Create a laptop login')).toHaveAccessibleDescription('For IT, by 9 Oct 2026');
    expect(await box('Read the safety rules')).toBeDisabled();

    await userEvent.click(contract);
    expect(contract).toBeChecked();
    expect(await screen.findByText('1 of 3 done')).toBeInTheDocument();
    expect(contract).toHaveAccessibleDescription('Done by Sol Marchetti, 9 Oct 2026, 09:00');
    expect(contract).toHaveFocus();
    await waitFor(() => expect(contract).not.toHaveAttribute('aria-busy'));

    await userEvent.click(contract);
    expect(await screen.findByText('0 of 3 done')).toBeInTheDocument();
    expect(contract).not.toBeChecked();
    expect(calls.filter(({ method }) => method === 'POST')).toHaveLength(2);
    const asked = calls.find(({ path }) => path === '/api/app/checklists');
    expect(asked?.query.get('box')).toBe('people');
  });

  it('go back when the API says no', async () => {
    mockApi({
      ...asPartner,
      [list]: page(checklist),
      'POST /api/app/checklist-tasks/task-1/complete': () => ({
        status: 403,
        body: { code: 'not_your_task', detail: 'Someone else has to tick off this task' },
      }),
    });
    renderRoute('/checklists/people');
    const contract = await box('File the signed contract');
    // Without a pause after it, so the tick has to be there before the API or a timer can help.
    fireEvent.click(contract);
    expect(contract).toBeChecked();
    expect(await screen.findByRole('alert')).toHaveTextContent('Someone else has to tick off');
    expect(contract).not.toBeChecked();
  });

  it('only have the own one for someone who looks after nobody', async () => {
    mockApi({ [list]: page({ ...checklist, kind: 'offboarding' }) });
    renderRoute('/checklists');
    expect(await screen.findByRole('heading', { name: 'Before you leave' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Other people' })).not.toBeInTheDocument();
  });

  it('do not let an empty list say to a manager that nobody leaves', async () => {
    mockApi({ 'GET /api/app/me': meAs('employee', 'manager'), [list]: page() });
    renderRoute('/checklists');
    await userEvent.click(await screen.findByRole('link', { name: 'Other people' }));
    expect(await screen.findByText(/HR has the ones for people who leave/)).toBeInTheDocument();
  });
});
