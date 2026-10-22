import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { departments, lookedAfter, petra, positions, profile, profileOf } from '../../test/people';
import { meAs, mockApi, renderRoute } from '../../test/render';

const asPartner = { 'GET /api/app/me': meAs('employee', 'hr_partner') };
const lists = {
  'GET /api/app/org/departments': departments,
  'GET /api/app/org/positions': positions,
  'GET /api/app/employees': { items: [petra], nextCursor: null },
};
const bodyOf = (calls: { method: string; body: unknown }[], method = 'POST') =>
  calls.find((call) => call.method === method)?.body;

describe('hiring', () => {
  it('is only offered to the people who may do it', async () => {
    mockApi(lists);
    const view = renderRoute('/people');
    await screen.findByRole('link', { name: 'Petra Vance' });
    expect(screen.queryByRole('link', { name: 'Hire someone' })).not.toBeInTheDocument();
    view.unmount();

    const calls = mockApi({});
    renderRoute('/people/new');
    expect(await screen.findByText('You do not have access to this page')).toBeInTheDocument();
    expect(calls).toEqual([]);
  });

  it('sends everything at once and goes to the new profile', async () => {
    const calls = mockApi({
      ...asPartner,
      ...lists,
      'POST /api/app/employees': { ...profile, id: 'petra' },
      ...profileOf(profile),
    });
    const { router } = renderRoute('/people');
    await userEvent.click(await screen.findByRole('link', { name: 'Hire someone' }));
    await screen.findByLabelText('Position');
    await userEvent.type(screen.getByLabelText('First name'), 'Petra');
    await userEvent.type(screen.getByLabelText('Last name'), 'Vance');
    await userEvent.type(screen.getByLabelText('Work email'), 'petra.vance@fernhill.example');
    fireEvent.change(screen.getByLabelText('First day'), { target: { value: '2026-11-02' } });
    await userEvent.selectOptions(screen.getByLabelText('Department'), 'ware');
    await userEvent.selectOptions(screen.getByLabelText('Position'), 'Picker');
    await userEvent.selectOptions(screen.getByLabelText('Contract'), 'Part time');
    await userEvent.clear(screen.getByLabelText('Hours a week'));
    await userEvent.type(screen.getByLabelText('Hours a week'), '20');
    await userEvent.click(screen.getByRole('radio', { name: 'Reports to nobody' }));
    await userEvent.selectOptions(screen.getByLabelText('Paid by the'), 'Hour');
    await userEvent.type(screen.getByLabelText('Pay for an hour in USD'), '19.5');
    expect(screen.getByText('$19.50 an hour')).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('Overtime is paid'));
    await userEvent.click(screen.getByRole('button', { name: 'Hire' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/people/petra'));
    expect(bodyOf(calls)).toEqual({
      firstName: 'Petra',
      lastName: 'Vance',
      workEmail: 'petra.vance@fernhill.example',
      birthDate: null,
      nationalId: null,
      startDate: '2026-11-02',
      job: {
        departmentId: 'ware',
        positionId: 'picker',
        employmentType: 'part_time',
        weeklyMinutes: 1200,
      },
      managerId: null,
      compensation: { payType: 'hourly', amountMinor: 1950, overtimeEligible: true },
      createAccount: true,
    });
  });

  it('puts every message next to its field', async () => {
    const messages = {
      workEmail: 'Enter an email address',
      'job.departmentId': 'Choose a department',
      managerId: 'Choose a manager, or that there is none',
      'compensation.amountMinor': 'Enter an amount',
    };
    const calls = mockApi({
      ...asPartner,
      ...lists,
      'POST /api/app/employees': () => ({
        status: 422,
        body: {
          detail: 'Some fields need attention',
          errors: Object.entries(messages).map(([path, message]) => ({ path, message })),
        },
      }),
    });
    renderRoute('/people/new');
    await screen.findByLabelText('Department');
    await userEvent.type(screen.getByLabelText('Pay for a year in USD'), 'a lot');
    await userEvent.click(screen.getByRole('button', { name: 'Hire' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/^Some fields need attention$/);
    expect(screen.getByLabelText('Work email')).toHaveAccessibleDescription(
      /Enter an email address$/,
    );
    expect(screen.getByLabelText('Work email')).toHaveFocus();
    expect(screen.getByLabelText('Department')).toHaveAccessibleDescription('Choose a department');
    expect(screen.getByRole('searchbox')).toHaveAccessibleDescription(messages.managerId);
    // Not null, which would mean that someone chose nobody.
    expect(bodyOf(calls)).toMatchObject({ managerId: '', compensation: { amountMinor: 0 } });
  });
});

describe('ending employment', () => {
  const end = async (table: Record<string, unknown>) => {
    const calls = mockApi({ ...profileOf(lookedAfter), ...table });
    renderRoute('/people/petra');
    await userEvent.click(await screen.findByRole('button', { name: 'End employment' }));
    return calls;
  };
  const fillIn = async (last: string) => {
    fireEvent.change(screen.getByLabelText('Last day worked'), { target: { value: last } });
    await userEvent.selectOptions(screen.getByLabelText('Reason'), 'Resigned');
    const buttons = screen.getAllByRole('button', { name: 'End employment' });
    await userEvent.click(buttons.at(-1)!);
  };

  it('is not offered to someone who may only read', async () => {
    mockApi(profileOf(profile));
    renderRoute('/people/petra');
    await screen.findByText('On 9 Oct 2026:');
    expect(screen.queryByRole('button', { name: 'End employment' })).not.toBeInTheDocument();
  });

  it('sends the day after the last one, and closes for a profile that has changed', async () => {
    let current: object = lookedAfter;
    const leaving = { ...lookedAfter.private, endDate: '2026-11-01', endReason: 'resigned' };
    const calls = await end({
      ...profileOf(() => ({ status: 200, body: current })),
      'POST /api/app/employees/petra/termination': () => {
        current = { ...lookedAfter, private: leaving };
        return { status: 200, body: current };
      },
    });
    await fillIn('2026-10-31');
    expect(await screen.findByText('31 Oct 2026')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(bodyOf(calls)).toEqual({ endDate: '2026-11-01', reason: 'resigned' });
    expect(screen.getByRole('button', { name: 'Take back the last day' })).toBeInTheDocument();
  });

  it('links to the people who need another manager first', async () => {
    await end({
      'POST /api/app/employees/petra/termination': () => ({
        status: 409,
        body: {
          code: 'has_reports',
          detail: 'These people need another manager from 2026-11-01 on: Luis Amado',
          errors: [{ path: 'reports.luis', message: 'Luis Amado' }],
        },
      }),
    });
    await fillIn('2026-10-31');
    expect(await screen.findByRole('link', { name: 'Luis Amado' })).toHaveAttribute(
      'href',
      '/people/luis/manager',
    );
    // The API names the day after, which is not the one in the form.
    expect(screen.getByRole('alert')).not.toHaveTextContent('2026-11-01');
  });

  it('warns when there is no way back', async () => {
    await end({});
    const last = screen.getByLabelText('Last day worked');
    fireEvent.change(last, { target: { value: '2026-10-08' } });
    expect(screen.getByText(/you cannot take it back/)).toBeInTheDocument();
    fireEvent.change(last, { target: { value: '2026-10-09' } });
    expect(screen.queryByText(/you cannot take it back/)).not.toBeInTheDocument();
  });

  it('can be taken back until the last day is over', async () => {
    const withEnd = (endDate: string) => ({
      ...lookedAfter,
      private: { ...lookedAfter.private, endDate, endReason: 'resigned' },
    });
    // Her last day is today.
    let current: object = withEnd('2026-10-10');
    const calls = mockApi({
      ...profileOf(() => ({ status: 200, body: current })),
      'DELETE /api/app/employees/petra/termination': () => {
        current = lookedAfter;
        return { status: 200, body: current };
      },
    });
    const view = renderRoute('/people/petra');
    await userEvent.click(await screen.findByRole('button', { name: 'Take back the last day' }));
    await userEvent.click(screen.getByRole('button', { name: 'Take it back' }));
    expect(await screen.findByRole('button', { name: 'End employment' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(calls.some(({ method }) => method === 'DELETE')).toBe(true);
    view.unmount();

    mockApi(profileOf(withEnd('2026-10-09')));
    renderRoute('/people/petra');
    await screen.findByText('On 9 Oct 2026:');
    expect(screen.queryByRole('button', { name: /last day|End/ })).not.toBeInTheDocument();
  });
});
