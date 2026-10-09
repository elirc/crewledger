import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { meAs, mockApi, redirected, renderRoute } from '../../test/render';
import { browser } from './sso';

const guest = { status: 401, body: { code: 'unauthenticated', detail: 'Sign in to continue' } };

/** An API with a session: signing in and out change the answer to "who am I?". */
function apiWithSession(names: string[], table: Parameters<typeof mockApi>[0] = {}) {
  let current: string | null = null;
  const session = {
    end: () => (current = null),
    calls: mockApi({
      'GET /api/app/me': () => {
        if (!current) return guest;
        const me = meAs('employee');
        return { status: 200, body: { ...me, user: { ...me.user, displayName: current } } };
      },
      'POST /api/app/auth/sign-in': () => {
        current = names.shift()!;
        return { status: 204 };
      },
      'POST /api/app/auth/sign-out': () => {
        current = null;
        return { status: 204 };
      },
      'GET /api/app/org/chart': () => (current ? { status: 200, body: { items: [] } } : guest),
      ...table,
    }),
  };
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
    session.end();
    await userEvent.click(screen.getAllByRole('link', { name: 'Org chart' })[0]!);
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(router.state.location.search).toBe('?next=%2Forg');
    await signIn();
    expect(await screen.findByRole('heading', { name: 'Org chart' })).toBeInTheDocument();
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
