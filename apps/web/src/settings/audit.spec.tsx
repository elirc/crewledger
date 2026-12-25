import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { meAs, mockApi, renderRoute } from '../../test/render';
import { describeDetails } from './audit-labels';

const asAdmin = { 'GET /api/app/me': meAs('employee', 'company_admin') };
const list = 'GET /api/app/audit';
const id = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const ended = {
  id: id(1),
  at: '2026-10-05T15:15:00.000Z',
  action: 'employee.terminated',
  actor: { type: 'user', id: id(2), name: 'Sol Marchetti' },
  target: { type: 'employee', id: id(3) },
  details: { endDate: '2026-11-01' },
};
const page = (...items: object[]) => ({ items, nextCursor: null });

describe('the audit log', () => {
  it('says what happened in words, with the last day that counts', async () => {
    mockApi({ ...asAdmin, [list]: page(ended) });
    renderRoute('/settings/audit');
    const row = within((await screen.findAllByRole('row'))[1]!);
    expect(row.getByRole('rowheader')).toHaveTextContent('5 Oct 2026, 10:15');
    expect(row.getByText('Employment ended')).toBeInTheDocument();
    expect(row.getByText('Last day: 31 Oct 2026')).toBeInTheDocument();
    expect(row.getByRole('link', { name: 'Open the profile' })).toHaveAttribute(
      'href',
      `/people/${id(3)}`,
    );
  });

  it('names whoever has no account here, and an action that is new', async () => {
    mockApi({
      ...asAdmin,
      [list]: page(
        { ...ended, action: 'planet.moved', actor: { type: 'user', id: id(4), name: null } },
        { ...ended, id: id(5), actor: { type: 'system', id: null, name: null } },
      ),
    });
    renderRoute('/settings/audit');
    expect(await screen.findByText('planet.moved')).toBeInTheDocument();
    expect(screen.getByText('Crewledger support')).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'Crewledger' })).toBeInTheDocument();
  });

  it('asks for days by the clock of the company, with the last one included', async () => {
    const calls = mockApi({ ...asAdmin, [list]: page(ended) });
    renderRoute('/settings/audit');
    await screen.findByText('Employment ended', { selector: 'td' });
    fireEvent.change(screen.getByLabelText('First day'), { target: { value: '2026-10-31' } });
    fireEvent.change(screen.getByLabelText('Last day'), { target: { value: '2026-11-01' } });
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    // The clocks change on the second one, which has 25 hours.
    await waitFor(() =>
      expect(Object.fromEntries(calls.at(-1)!.query)).toEqual({
        from: '2026-10-31T05:00:00.000Z',
        to: '2026-11-02T06:00:00.000Z',
      }),
    );

    const before = calls.length;
    fireEvent.change(screen.getByLabelText('Last day'), { target: { value: '2026-10-01' } });
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(await screen.findByText('Choose the first day or a later one')).toBeInTheDocument();
    expect(calls).toHaveLength(before);
  });

  it('can be about one kind of change, and about one person who made them', async () => {
    const calls = mockApi({ ...asAdmin, [list]: page(ended) });
    renderRoute('/settings/audit');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Only show what Sol Marchetti did' }),
    );
    expect(await screen.findByText(/^Only what Sol Marchetti did/)).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('What happened'), 'Employment ended');
    await waitFor(() =>
      expect(Object.fromEntries(calls.at(-1)!.query)).toEqual({
        action: 'employee.terminated',
        actorId: id(2),
      }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Show everyone' }));
    await waitFor(() => expect(calls.at(-1)!.query.has('actorId')).toBe(false));
  });
});

describe('the details of an entry', () => {
  it.each([
    [{ effectiveFrom: '2026-10-01', effectiveTo: null }, ['First day: 1 Oct 2026']],
    [{ day: '2027-06-21', name: 'Midsummer' }, ['Day: 21 Jun 2027', 'Name: Midsummer']],
    [{ employeeId: id(3), kind: 'id_check', aboutPay: false }, ['Kind: id check', 'About pay: no']],
    [
      { rolesAdded: ['hr_partner'], rolesRemoved: [], hrDepartmentsAdded: [id(6)] },
      ['Roles added: hr partner'],
    ],
    [{ changes: { timeZone: { from: 'UTC', to: 'Asia/Tokyo' } } }, ['Changed: time zone']],
    [{ from: id(6), to: null }, []],
    [{ weeklyMinutes: 2250 }, ['Weekly hours: 37 h 30 min']],
  ])('%j', (details, lines) => {
    expect(describeDetails(details)).toEqual(lines);
  });
});
