import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderRoute } from '../../test/render';

const petra = {
  id: 'petra',
  number: 'F0004',
  firstName: 'Petra',
  lastName: 'Vance',
  workEmail: 'petra.vance@fernhill.example',
  status: 'active',
  positionTitle: 'Picker',
  departmentName: 'Warehouse',
};
const luis = { ...petra, id: 'luis', firstName: 'Luis', lastName: 'Amado' };
const profile = {
  ...petra,
  startDate: '2025-01-06',
  manager: { id: 'hana', name: 'Hana Brook' },
  isSelf: false,
  canUpdateContact: false,
};
const privateDetails = {
  phone: '555 0100',
  personalEmail: null,
  address: '1 Test Lane',
  birthDate: '1990-04-02',
  nationalId: 'FAKE-ID-00000004',
  endDate: null,
};
const departments = {
  items: [
    {
      id: 'ops',
      parentId: null,
      code: 'OPS',
      name: 'Operations',
      children: [{ id: 'ware', parentId: 'ops', code: 'WARE', name: 'Warehouse', children: [] }],
    },
  ],
};

describe('people page', () => {
  it('lists people and loads more when asked', async () => {
    const calls = mockApi({
      'GET /api/app/org/departments': departments,
      'GET /api/app/employees': ({ query }: { query: URLSearchParams }) => ({
        status: 200,
        body: query.get('cursor')
          ? { items: [petra], nextCursor: null }
          : { items: [luis], nextCursor: 'luis' },
      }),
    });
    renderRoute('/people');
    const list = await screen.findByRole('list', { name: 'People' });
    expect(within(list).getByRole('link', { name: 'Luis Amado' })).toHaveAttribute(
      'href',
      '/people/luis',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(await within(list).findByRole('link', { name: 'Petra Vance' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
    expect(calls.at(-1)?.query.get('cursor')).toBe('luis');
  });

  it('sends the filters to the API', async () => {
    const calls = mockApi({
      'GET /api/app/org/departments': departments,
      'GET /api/app/employees': { items: [], nextCursor: null },
    });
    renderRoute('/people');
    expect(await screen.findByText('Nobody matches')).toBeInTheDocument();
    await screen.findByRole('option', { name: /Warehouse/ });
    await userEvent.selectOptions(screen.getByLabelText('Department'), 'ware');
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'left');
    await userEvent.type(screen.getByLabelText('Name, number or email'), 'petra');
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    await screen.findByText('Nobody matches');
    const last = calls.filter((call) => call.path === '/api/app/employees').at(-1);
    expect(Object.fromEntries(last!.query)).toEqual({
      q: 'petra',
      departmentId: 'ware',
      status: 'left',
    });
  });

  it('shows what went wrong', async () => {
    mockApi({
      'GET /api/app/org/departments': departments,
      'GET /api/app/employees': () => ({ status: 401, body: { detail: 'Sign in to continue' } }),
    });
    renderRoute('/people');
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign in to continue');
  });
});

/** Someone comes back to the tab after a minute, and the page loads its data again. */
async function comeBackLater(calls: unknown[]) {
  const before = calls.length;
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
  try {
    window.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(calls).toHaveLength(before + 1));
  } finally {
    clock.mockRestore();
  }
}

describe('profile page', () => {
  it('shows a colleague without private details or a way to change them', async () => {
    mockApi({ 'GET /api/app/employees/petra': profile });
    renderRoute('/people/petra');
    expect(await screen.findByRole('heading', { name: 'Petra Vance' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Hana Brook' })).toHaveAttribute(
      'href',
      '/people/hana',
    );
    expect(screen.queryByText('Private details')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Change/ })).not.toBeInTheDocument();
  });

  it('saves only the contact details that someone changed about themself', async () => {
    const mine = { ...profile, isSelf: true, canUpdateContact: true, private: privateDetails };
    const calls = mockApi({
      'GET /api/app/employees/petra': mine,
      'PATCH /api/app/me/contact': {
        ...mine,
        private: { ...privateDetails, phone: null, address: '2 Test Lane' },
      },
    });
    renderRoute('/people/petra');
    await userEvent.click(await screen.findByRole('button', { name: 'Change contact details' }));
    await userEvent.clear(screen.getByLabelText('Phone'));
    await userEvent.clear(screen.getByLabelText('Address'));
    await userEvent.type(screen.getByLabelText('Address'), '2 Test Lane');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('2 Test Lane')).toBeInTheDocument();
    expect(calls.at(-1)).toMatchObject({
      method: 'PATCH',
      body: { phone: null, address: '2 Test Lane' },
    });
  });

  it('does not undo what someone else changed while the form was open', async () => {
    let current = { ...profile, canUpdateContact: true, private: privateDetails };
    const calls = mockApi({
      'GET /api/app/employees/petra': () => ({ status: 200, body: current }),
      'PATCH /api/app/employees/petra': () => ({ status: 200, body: current }),
    });
    renderRoute('/people/petra');
    await userEvent.click(await screen.findByRole('button', { name: 'Change contact details' }));
    current = {
      ...current,
      positionTitle: 'Senior picker',
      private: { ...privateDetails, phone: '555 0199' },
    };
    await comeBackLater(calls);
    await screen.findByText('Senior picker, Warehouse');
    await userEvent.clear(screen.getByLabelText('Address'));
    await userEvent.type(screen.getByLabelText('Address'), '2 Test Lane');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls.at(-1)?.method).toBe('PATCH'));
    expect(calls.at(-1)?.body).toEqual({ address: '2 Test Lane' });
  });

  it('keeps an open form when loading the profile again fails', async () => {
    let online = true;
    const calls = mockApi({
      'GET /api/app/employees/petra': () =>
        online
          ? { status: 200, body: { ...profile, canUpdateContact: true, private: privateDetails } }
          : { status: 400, body: { detail: 'Not now' } },
    });
    renderRoute('/people/petra');
    await userEvent.click(await screen.findByRole('button', { name: 'Change contact details' }));
    await userEvent.type(screen.getByLabelText('Personal email'), 'petra@home.example');
    online = false;
    await comeBackLater(calls);
    expect(await screen.findByRole('alert')).toHaveTextContent('Not now');
    expect(screen.getByLabelText('Personal email')).toHaveValue('petra@home.example');
  });

  it('shows next to the field what the API refused', async () => {
    mockApi({
      'GET /api/app/employees/petra': {
        ...profile,
        canUpdateContact: true,
        private: privateDetails,
      },
      'PATCH /api/app/employees/petra': () => ({
        status: 422,
        body: {
          detail: 'Some fields need attention',
          errors: [{ path: 'personalEmail', message: 'Enter an email address' }],
        },
      }),
    });
    renderRoute('/people/petra');
    await userEvent.click(await screen.findByRole('button', { name: 'Change contact details' }));
    await userEvent.type(screen.getByLabelText('Personal email'), 'nowhere');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Enter an email address')).toBeInTheDocument();
    expect(screen.getByLabelText('Personal email')).toHaveValue('nowhere');
  });

  it('shows HR the last day someone works here, not the day after', async () => {
    mockApi({
      'GET /api/app/employees/petra': {
        ...profile,
        private: { ...privateDetails, endDate: '2027-01-01' },
      },
    });
    renderRoute('/people/petra');
    expect(await screen.findByText('Last day')).toBeInTheDocument();
    expect(screen.getByText('2026-12-31')).toBeInTheDocument();
  });

  it('says so when there is no such person', async () => {
    mockApi({
      'GET /api/app/employees/petra': () => ({ status: 404, body: { detail: 'Not found' } }),
    });
    renderRoute('/people/petra');
    expect(await screen.findByText('We could not find that page')).toBeInTheDocument();
  });
});
