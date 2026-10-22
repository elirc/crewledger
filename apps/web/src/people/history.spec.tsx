import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  asOfToday,
  departments,
  jobs,
  lookedAfter,
  petra,
  picker,
  positions,
  profile,
  profileOf,
} from '../../test/people';
import { mockApi, renderRoute } from '../../test/render';

const salary = {
  payType: 'salaried',
  rate: { amountMinor: 3_350_000, currency: 'USD' },
  overtimeEligible: false,
};
const packer = { ...picker, position: { id: 'packer', title: 'Packer' }, weeklyMinutes: 2250 };
/** She became a picker when she was hired, and is going to be a packer from 1 December. */
const planned = {
  kind: 'job',
  items: [
    { ...packer, effectiveFrom: '2026-12-01', effectiveTo: null },
    { ...picker, effectiveFrom: '2025-01-06', effectiveTo: '2026-12-01' },
  ],
};
const tabs = () =>
  within(screen.getByRole('navigation', { name: 'About Petra Vance' }))
    .getAllByRole('link')
    .map((tab) => tab.textContent);
const cellsOf = (row: HTMLElement) =>
  within(row)
    .getAllByRole('cell')
    .map((cell) => cell.textContent);
const dialogIsGone = () =>
  waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

describe('the tabs of a profile', () => {
  it('leave pay out when the API does not send any', async () => {
    mockApi(profileOf(profile));
    renderRoute('/people/petra');
    expect(await screen.findByText('On 9 Oct 2026:')).toBeInTheDocument();
    expect(tabs()).toEqual(['Profile', 'Job', 'Manager']);
    expect(screen.queryByText('Pay')).not.toBeInTheDocument();
  });

  it('have pay for someone who may see it, also when there is none today', async () => {
    mockApi(profileOf(profile, { ...asOfToday, compensation: null }));
    renderRoute('/people/petra');
    await screen.findByText('On 9 Oct 2026:');
    expect(tabs()).toEqual(['Profile', 'Job', 'Manager', 'Pay']);
  });
});

describe('the job on a day', () => {
  it('is the one of today first, and then of the day that someone chooses', async () => {
    const calls = mockApi(
      profileOf(profile, ({ query }: { query: URLSearchParams }) => ({
        status: 200,
        body:
          query.get('day') === '2026-10-09'
            ? { ...asOfToday, compensation: salary }
            : { day: query.get('day'), job: null, manager: null, compensation: null },
      })),
    );
    renderRoute('/people/petra');
    expect(await screen.findByText('$33,500.00 a year')).toBeInTheDocument();
    expect(screen.getByText('40 h')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('As of'), { target: { value: '2025-01-05' } });
    expect(
      await screen.findByText('Petra does not have a job here on 5 Jan 2025.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('$33,500.00 a year')).not.toBeInTheDocument();
    expect(calls.filter(({ path }) => path.endsWith('/as-of'))).toHaveLength(2);
  });

  it('does not ask about plans for someone who may not know them', async () => {
    const calls = mockApi(profileOf(profile));
    renderRoute('/people/petra');
    const day = await screen.findByLabelText('As of');
    await screen.findByText('On 9 Oct 2026:');
    const before = calls.length;
    fireEvent.change(day, { target: { value: '2026-10-10' } });
    expect(screen.getByText('Choose today or an earlier day')).toBeInTheDocument();
    expect(day).toBeInvalid();
    expect(calls).toHaveLength(before);
  });
});

describe('the history', () => {
  it('shows the last day of a job, not the day after, and what is planned', async () => {
    mockApi({ ...profileOf(profile), 'GET /api/app/employees/petra/history': planned });
    renderRoute('/people/petra/job');
    const table = await screen.findByRole('table', { name: 'Job history' });
    const [, coming, now] = within(table).getAllByRole('row');
    expect(within(coming!).getByRole('rowheader')).toHaveTextContent('1 Dec 2026');
    expect(cellsOf(coming!)).toEqual([
      'No end',
      'Packer',
      'Warehouse',
      'Full time',
      '37 h 30 min',
      'Planned',
    ]);
    expect(cellsOf(now!)[0]).toBe('30 Nov 2026');
    expect(cellsOf(now!).at(-1)).toBe('Today');
    expect(screen.queryByRole('button', { name: 'Change job' })).not.toBeInTheDocument();
  });

  it('shows what someone was paid, by the year or by the hour', async () => {
    const calls = mockApi({
      ...profileOf(profile, { ...asOfToday, compensation: salary }),
      'GET /api/app/employees/petra/history': {
        kind: 'compensation',
        items: [
          { ...salary, effectiveFrom: '2026-04-01', effectiveTo: null },
          {
            payType: 'hourly',
            rate: { amountMinor: 1_550, currency: 'USD' },
            overtimeEligible: true,
            effectiveFrom: '2025-01-06',
            effectiveTo: '2026-04-01',
          },
        ],
      },
    });
    renderRoute('/people/petra/pay');
    const table = await screen.findByRole('table', { name: 'Pay history' });
    const [, now, before] = within(table).getAllByRole('row');
    expect(cellsOf(now!)).toEqual(['No end', '$33,500.00 a year', 'Not paid', 'Today']);
    expect(cellsOf(before!)).toEqual(['31 Mar 2026', '$15.50 an hour', 'Paid', 'Over']);
    const asked = calls.find(({ path }) => path.endsWith('/history'));
    expect(asked?.query.get('kind')).toBe('compensation');
  });

  it('says so when the API refuses it', async () => {
    mockApi({
      ...profileOf(profile),
      'GET /api/app/employees/petra/history': () => ({
        status: 403,
        body: { code: 'forbidden', detail: 'You do not have access to this' },
      }),
    });
    renderRoute('/people/petra/pay');
    expect(await screen.findByRole('alert')).toHaveTextContent('You do not have access to this');
  });
});

describe('changing a job', () => {
  const change = async (history: object) => {
    const calls = mockApi({
      ...profileOf(lookedAfter),
      'GET /api/app/employees/petra/history': history,
      'GET /api/app/org/departments': departments,
      'GET /api/app/org/positions': positions,
      'POST /api/app/employees/petra/job-changes': history,
    });
    renderRoute('/people/petra/job');
    await userEvent.click(await screen.findByRole('button', { name: 'Change job' }));
    await screen.findByLabelText('Position');
    return calls;
  };
  const save = () => userEvent.click(screen.getByRole('button', { name: 'Change' }));

  it('starts with what someone has, and sends the day after the last one', async () => {
    const calls = await change(jobs);
    expect(screen.getByLabelText('Department')).toHaveValue('ware');
    expect(screen.getByLabelText('First day')).toHaveValue('2026-10-09');
    expect(screen.queryByRole('option', { name: 'Finance' })).not.toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Position'), 'Packer');
    fireEvent.change(screen.getByLabelText('Last day, if there is one'), {
      target: { value: '2026-12-31' },
    });
    const hours = screen.getByLabelText('Hours a week');
    expect(hours).toHaveValue('40');
    await userEvent.clear(hours);
    await userEvent.type(hours, '37.5');
    await save();
    await dialogIsGone();
    expect(calls.find(({ method }) => method === 'POST')?.body).toEqual({
      effectiveFrom: '2026-10-09',
      effectiveTo: '2027-01-01',
      departmentId: 'ware',
      positionId: 'packer',
      employmentType: 'full_time',
      weeklyMinutes: 2250,
    });
  });

  it('warns about a plan that it takes the place of', async () => {
    const calls = await change(planned);
    expect(screen.getByText('Packer, Warehouse from 1 Dec 2026')).toBeInTheDocument();
    const last = screen.getByLabelText('Last day, if there is one');
    // The day before the plan starts, so both can be true.
    fireEvent.change(last, { target: { value: '2026-11-30' } });
    expect(screen.queryByText(/from 1 Dec 2026/)).not.toBeInTheDocument();
    fireEvent.change(last, { target: { value: '2026-12-01' } });
    expect(screen.getByText(/from 1 Dec 2026/)).toBeInTheDocument();
    fireEvent.change(last, { target: { value: '' } });
    await save();
    await dialogIsGone();
    expect(calls.find(({ method }) => method === 'POST')?.body).toMatchObject({
      positionId: 'picker',
      effectiveTo: null,
    });
  });

  it('starts with the job on the first day, so that a plan before it stays', async () => {
    const calls = await change(planned);
    expect(screen.getByText(/^Starts with the job/)).toHaveTextContent('Picker, Warehouse.');
    const first = screen.getByLabelText('First day');
    fireEvent.change(first, { target: { value: '2027-01-01' } });
    expect(screen.getByText(/^Starts with the job/)).toHaveTextContent('Packer, Warehouse.');
    const hours = screen.getByLabelText('Hours a week');
    expect(hours).toHaveValue('37.5');
    await userEvent.clear(hours);
    await userEvent.type(hours, '20');
    // What is typed stays as long as the day is in the same job, also on the way to it.
    fireEvent.change(first, { target: { value: '0002-02-01' } });
    fireEvent.change(first, { target: { value: '2027-02-01' } });
    await save();
    await dialogIsGone();
    expect(calls.find(({ method }) => method === 'POST')?.body).toMatchObject({
      effectiveFrom: '2027-02-01',
      positionId: 'packer',
      weeklyMinutes: 1200,
    });
  });

  it('names a plan that starts on the first day itself', async () => {
    await change(planned);
    const first = screen.getByLabelText('First day');
    fireEvent.change(first, { target: { value: '2026-12-01' } });
    expect(screen.getByText('Packer, Warehouse from 1 Dec 2026')).toBeInTheDocument();
    fireEvent.change(first, { target: { value: '2026-12-02' } });
    expect(screen.queryByText(/from 1 Dec 2026/)).not.toBeInTheDocument();
  });

  it('survives a year with a digit too many', async () => {
    await change(jobs);
    const last = screen.getByLabelText('Last day, if there is one');
    fireEvent.change(last, { target: { value: '20266-12-31' } });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('keeps the message about the last day true for the page', async () => {
    const calls = await change(jobs);
    const last = screen.getByLabelText('Last day, if there is one');
    fireEvent.change(last, { target: { value: '2026-10-08' } });
    await save();
    expect(await screen.findByText('Choose the first day or a later one')).toBeInTheDocument();
    expect(last).toHaveFocus();
    expect(calls.some(({ method }) => method === 'POST')).toBe(false);
  });

  it('keeps a department that is not on the list any more', async () => {
    const old = { ...picker, department: { id: 'yard', name: 'Yard' } };
    await change({
      kind: 'job',
      items: [{ ...old, effectiveFrom: '2025-01-06', effectiveTo: null }],
    });
    expect(screen.getByLabelText('Department')).toHaveValue('yard');
  });
});

describe('changing a manager', () => {
  const people = {
    items: [
      { ...petra, id: 'dele', firstName: 'Dele', lastName: 'Osei', positionTitle: 'Lead' },
      { ...petra, id: 'old', firstName: 'Dele', lastName: 'Gone', status: 'left' },
      petra,
    ],
    nextCursor: null,
  };
  const always = { manager: profile.manager, effectiveFrom: '2025-01-06', effectiveTo: null };
  const change = async (items: object[] = [always], found: object = people) => {
    const calls = mockApi({
      ...profileOf(lookedAfter),
      'GET /api/app/employees/petra/history': { kind: 'manager', items },
      'GET /api/app/employees': found,
      'POST /api/app/employees/petra/manager-changes': {},
    });
    renderRoute('/people/petra/manager');
    await userEvent.click(await screen.findByRole('button', { name: 'Change manager' }));
    return calls;
  };
  const sent = (calls: { method: string; body: unknown }[]) =>
    calls.find(({ method }) => method === 'POST')?.body;

  it('finds the new one by name, and leaves out who cannot be it', async () => {
    const calls = await change();
    const group = within(screen.getByRole('group', { name: 'New manager' }));
    expect(group.getByRole('radio', { name: 'Hana Brook' })).toBeChecked();
    await userEvent.type(group.getByRole('searchbox'), 'dele{Enter}');
    await userEvent.click(await group.findByRole('radio', { name: 'Dele Osei, Lead' }));
    expect(group.queryByRole('radio', { name: /Gone|Petra/ })).not.toBeInTheDocument();
    expect(group.queryByRole('radio', { name: 'Hana Brook' })).not.toBeInTheDocument();
    expect(sent(calls)).toBeUndefined();
    await userEvent.click(screen.getByRole('button', { name: 'Change' }));
    await dialogIsGone();
    expect(sent(calls)).toEqual({
      effectiveFrom: '2026-10-09',
      effectiveTo: null,
      managerId: 'dele',
    });
  });

  it('starts with the manager on the first day', async () => {
    const owen = { id: 'owen', name: 'Owen Castellan' };
    await change([
      { manager: owen, effectiveFrom: '2026-12-01', effectiveTo: '2027-01-01' },
      { ...always, effectiveTo: '2026-12-01' },
    ]);
    const first = screen.getByLabelText('First day');
    fireEvent.change(first, { target: { value: '2026-12-31' } });
    expect(screen.getByRole('radio', { name: 'Owen Castellan' })).toBeChecked();
    fireEvent.change(first, { target: { value: '2027-01-01' } });
    expect(screen.getByRole('radio', { name: 'Reports to nobody' })).toBeChecked();
  });

  it('does not say that nobody matches when there is more to look at', async () => {
    const [, gone] = people.items;
    await change([always], { items: [gone], nextCursor: 'more' });
    await userEvent.type(screen.getByRole('searchbox'), 'dele');
    expect(await screen.findByText(/^More people match/)).toBeInTheDocument();
    expect(screen.queryByText('Nobody matches.')).not.toBeInTheDocument();
  });

  it('can be to nobody', async () => {
    const calls = await change();
    await userEvent.click(screen.getByRole('radio', { name: 'Reports to nobody' }));
    await userEvent.click(screen.getByRole('button', { name: 'Change' }));
    await dialogIsGone();
    expect(sent(calls)).toMatchObject({ managerId: null });
  });
});
