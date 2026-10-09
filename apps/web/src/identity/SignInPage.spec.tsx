import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { changeWindow, comeBack, meAs, mockApi, redirected, renderRoute } from '../../test/render';
import { browser } from './sso';

const guest = { status: 401, body: { code: 'unauthenticated', detail: 'Sign in to continue' } };

const petrasProfile = {
  id: 'petra',
  number: 'F0004',
  firstName: 'Petra',
  lastName: 'Vance',
  workEmail: 'petra.vance@fernhill.example',
  status: 'active',
  positionTitle: 'Picker',
  departmentName: 'Warehouse',
  startDate: '2025-01-06',
  manager: null,
  isSelf: true,
  canUpdateContact: true,
  private: {
    phone: null,
    personalEmail: null,
    address: '1 Test Lane',
    birthDate: '1990-04-02',
    nationalId: 'FAKE-ID-00000004',
    endDate: null,
  },
};

interface Session {
  /** Who the cookie belongs to. Setting it is what happens in another tab. */
  name: string | null;
  calls: ReturnType<typeof mockApi>;
}

/** An API with a session: signing in and out change the answer to "who am I?". */
function apiWithSession(names: string[], table: Parameters<typeof mockApi>[0] = {}): Session {
  const session: Session = { name: null, calls: [] };
  session.calls = mockApi({
    'GET /api/app/me': () => {
      const { name } = session;
      if (!name) return guest;
      const me = meAs('employee');
      return { status: 200, body: { ...me, user: { ...me.user, id: name, displayName: name } } };
    },
    'POST /api/app/auth/sign-in': () => {
      session.name = names.shift()!;
      return { status: 204 };
    },
    'POST /api/app/auth/sign-out': () => {
      session.name = null;
      return { status: 204 };
    },
    'GET /api/app/org/chart': () => (session.name ? { status: 200, body: { items: [] } } : guest),
    ...table,
  });
  return session;
}

async function signIn() {
  await userEvent.type(await screen.findByLabelText('Work email'), 'petra.vance@fernhill.example');
  await userEvent.type(screen.getByLabelText('Password'), 'correct horse');
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

describe('signing in', () => {
  it('comes first for a guest, and leads back to the page they opened', async () => {
    const { calls } = apiWithSession(['Petra Vance']);
    const { router } = renderRoute('/org?level=2');
    await signIn();
    expect(await screen.findByText('Nobody works here yet')).toBeInTheDocument();
    expect(router.state.location).toMatchObject({ pathname: '/org', search: '?level=2' });
    expect(calls.find((call) => call.method === 'POST')?.body).toEqual({
      email: 'petra.vance@fernhill.example',
      password: 'correct horse',
    });
  });

  it('never leads to another site', async () => {
    apiWithSession(['Petra Vance']);
    const { router } = renderRoute('/sign-in?next=//evil.example/people');
    await signIn();
    expect(await screen.findByRole('heading', { name: 'Hello, Petra Vance' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/');
  });

  it('says that the password is wrong, and keeps the address', async () => {
    apiWithSession([], {
      'POST /api/app/auth/sign-in': () => ({
        status: 401,
        body: { code: 'invalid_credentials', detail: 'The password is not right' },
      }),
    });
    renderRoute('/sign-in');
    await signIn();
    expect(await screen.findByRole('alert')).toHaveTextContent('The password is not right');
    expect(screen.getByLabelText('Work email')).toHaveValue('petra.vance@fernhill.example');
  });

  it('is skipped by someone who is signed in already', async () => {
    mockApi({ 'GET /api/app/org/chart': { items: [] } });
    const { router } = renderRoute('/sign-in?next=/org');
    expect(await screen.findByRole('heading', { name: 'Org chart' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/org');
  });
});

describe('company SSO', () => {
  const start = 'GET /api/app/auth/sso/start';
  const useSso = async () =>
    userEvent.click(await screen.findByRole('button', { name: 'Use company SSO' }));
  let goTo: jest.SpyInstance;
  beforeEach(() => {
    goTo = jest.spyOn(browser, 'goTo').mockImplementation(() => {});
  });
  afterEach(() => goTo.mockRestore());

  it('leaves for the identity provider with the address someone typed', async () => {
    apiWithSession([], { [start]: () => redirected });
    renderRoute('/sign-in');
    await userEvent.type(await screen.findByLabelText('Work email'), 'petra+x@fernhill.example');
    await useSso();
    await waitFor(() => expect(goTo).toHaveBeenCalledTimes(1));
    expect(goTo).toHaveBeenCalledWith('/api/app/auth/sso/start?email=petra%2Bx%40fernhill.example');
  });

  it('stays here when the API says no', async () => {
    apiWithSession([], {
      [start]: () => ({
        status: 422,
        body: {
          code: 'validation_failed',
          detail: 'Some fields need attention',
          errors: [{ path: 'email', message: 'Enter an email address' }],
        },
      }),
    });
    renderRoute('/sign-in');
    await useSso();
    const email = await screen.findByLabelText('Work email');
    await waitFor(() => expect(email).toHaveAccessibleDescription('Enter an email address'));
    expect(goTo).not.toHaveBeenCalled();
  });

  it('passes on that the company of this address does not have it', async () => {
    const detail = 'Single sign-on is not set up for this address. Sign in with your password';
    apiWithSession([], {
      [start]: () => ({ status: 404, body: { code: 'sso_not_set_up', detail } }),
    });
    renderRoute('/sign-in');
    await useSso();
    expect(await screen.findByRole('alert')).toHaveTextContent(detail);
    expect(goTo).not.toHaveBeenCalled();
  });

  it.each([
    ['sso_no_account', 'There is no active account for this address. Ask your HR team'],
    ['sso_expired', 'This sign-in took too long or was already used. Start again'],
    ['Call+555+0100', 'Company SSO did not work. Try again, or sign in with your password'],
  ])('explains why the API sent the browser back with %s', async (code, message) => {
    apiWithSession(['Petra Vance']);
    renderRoute(`/sign-in?sso=${code}`);
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    await signIn();
    expect(await screen.findByRole('heading', { name: 'Hello, Petra Vance' })).toBeInTheDocument();
  });

  it('says so where there is no single sign-on, until someone tries the password', async () => {
    apiWithSession(['Petra Vance'], {
      [start]: () => ({
        status: 404,
        body: { code: 'not_found', detail: 'Single sign-on was not found' },
      }),
    });
    renderRoute('/sign-in');
    await useSso();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Company SSO is not available here. Sign in with your password',
    );
    expect(goTo).not.toHaveBeenCalled();
    await signIn();
    expect(await screen.findByRole('heading', { name: 'Hello, Petra Vance' })).toBeInTheDocument();
  });
});

describe('a session that ended', () => {
  it('shows the sign-in page as soon as the API says so', async () => {
    const session = apiWithSession(['Petra Vance', 'Petra Vance']);
    const { router } = renderRoute('/');
    await signIn();
    await screen.findByRole('heading', { name: 'Hello, Petra Vance' });
    session.name = null;
    await userEvent.click(screen.getAllByRole('link', { name: 'Org chart' })[0]!);
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(router.state.location.search).toBe('?next=%2Forg');
    await signIn();
    expect(await screen.findByRole('heading', { name: 'Org chart' })).toBeInTheDocument();
  });

  it.each([
    ['a second tab, after the first session ended', comeBack, true],
    ['a second tab', comeBack, false],
    ['a second window', changeWindow, false],
  ])('hides one person from another who signs in from %s', async (_where, goBack, ends) => {
    const session: Session = apiWithSession(['Petra Vance'], {
      'GET /api/app/employees/petra': () =>
        session.name === 'Petra Vance'
          ? { status: 200, body: petrasProfile }
          : { status: 403, body: { code: 'forbidden', detail: 'You do not have access to this' } },
    });
    renderRoute('/people/petra');
    await signIn();
    expect(await screen.findByText('1 Test Lane')).toBeInTheDocument();
    if (ends) {
      session.name = null;
      goBack();
      await screen.findByRole('heading', { name: 'Sign in' });
    }
    session.name = 'Hana Brook';
    goBack();
    await screen.findByRole('button', { name: 'Account of Hana Brook' });
    expect(screen.queryByText('1 Test Lane')).not.toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent('You do not have access to this');
    expect(screen.queryByText('1 Test Lane')).not.toBeInTheDocument();
  });

  it('leaves nothing for the next person at the same computer', async () => {
    apiWithSession(['Petra Vance', 'Hana Brook']);
    const { router } = renderRoute('/');
    await signIn();
    await userEvent.click(await screen.findByRole('button', { name: /Petra Vance/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();

    await act(() => router.navigate('/'));
    await waitFor(() => expect(router.state.location.pathname).toBe('/sign-in'));
    expect(screen.queryByText(/Petra Vance/)).not.toBeInTheDocument();
    await signIn();
    expect(await screen.findByRole('heading', { name: 'Hello, Hana Brook' })).toBeInTheDocument();
    expect(screen.queryByText(/Petra Vance/)).not.toBeInTheDocument();
  });
});
