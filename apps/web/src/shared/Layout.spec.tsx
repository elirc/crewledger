import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { matrix } from '../../../../packages/permissions/src';
import { meAs, mockApi, renderRoute } from '../../test/render';
import { navigation } from './navigation';

const links = async () => {
  const nav = await screen.findByRole('navigation', { name: 'Main' });
  return within(nav)
    .getAllByRole('link')
    .map((link) => link.textContent);
};

describe('the main navigation', () => {
  it('shows what someone may use', async () => {
    mockApi({ 'GET /api/app/me': meAs('employee') });
    renderRoute('/');
    expect(await links()).toEqual(['Home', 'People', 'Org chart', 'Approvals', 'Checklists']);
  });

  it('has no pages about people for a system administrator', async () => {
    mockApi({ 'GET /api/app/me': meAs('system_admin') });
    renderRoute('/');
    expect(await links()).toEqual(['Home']);
  });

  it('only asks for permissions that exist', () => {
    for (const { permission } of navigation) expect(matrix).toHaveProperty([permission]);
  });

  it('says which page is open, and moves the focus to it', async () => {
    mockApi({ 'GET /api/app/org/chart': { items: [] } });
    renderRoute('/');
    const nav = within(await screen.findByRole('navigation', { name: 'Main' }));
    expect(nav.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('main')).not.toHaveFocus();
    await userEvent.click(nav.getByRole('link', { name: 'Org chart' }));
    await waitFor(() => expect(screen.getByRole('main')).toHaveFocus());
    expect(nav.getByRole('link', { name: 'Org chart' })).toHaveAttribute('aria-current', 'page');
    expect(nav.getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current');
  });

  it('opens with a button on a narrow screen, and closes on the next page', async () => {
    mockApi({ 'GET /api/app/org/chart': { items: [] } });
    renderRoute('/');
    const button = await screen.findByRole('button', { name: 'Menu' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(button).toHaveAttribute('aria-controls', nav.id);
    await userEvent.click(within(nav).getByRole('link', { name: 'Org chart' }));
    await waitFor(() => expect(button).toHaveAttribute('aria-expanded', 'false'));
  });
});

describe('the account menu', () => {
  const open = async () => {
    const button = await screen.findByRole('button', { name: 'Account of Petra Vance' });
    button.focus();
    await userEvent.keyboard('{Enter}');
    return button;
  };

  it('works with a keyboard', async () => {
    mockApi({});
    renderRoute('/');
    const button = await open();
    await userEvent.tab();
    expect(screen.getByRole('link', { name: 'My profile' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('link', { name: 'My profile' })).not.toBeInTheDocument();
  });

  it('closes when someone goes on somewhere else', async () => {
    mockApi({});
    renderRoute('/');
    const button = await open();
    await userEvent.click(screen.getByRole('heading', { name: 'Hello, Petra Vance' }));
    expect(button).toHaveAttribute('aria-expanded', 'false');
    await open();
    await userEvent.tab();
    await userEvent.tab();
    expect(button).toHaveAttribute('aria-expanded', 'true');
    await userEvent.tab();
    expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  it('says so when signing out did not work', async () => {
    mockApi({
      'POST /api/app/auth/sign-out': () => ({ status: 400, body: { detail: 'Not now' } }),
    });
    renderRoute('/');
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Not now');
    expect(screen.getByRole('button', { name: 'Sign out' })).not.toHaveAttribute('aria-busy');
  });

  it('has no profile for an account without an employee record', async () => {
    mockApi({ 'GET /api/app/me': { ...meAs('company_admin'), employeeId: null } });
    renderRoute('/');
    await open();
    expect(screen.queryByRole('link', { name: 'My profile' })).not.toBeInTheDocument();
  });
});

describe('when nobody can say who is signed in', () => {
  it('offers to try again instead of asking for a password', async () => {
    let answers = 0;
    mockApi({
      'GET /api/app/me': () =>
        (answers += 1) === 1
          ? { status: 429, body: { code: 'http_429', detail: 'Too many requests' } }
          : { status: 200, body: meAs('employee') },
    });
    renderRoute('/');
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many requests');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Hello, Petra Vance' })).toBeInTheDocument();
  });
});
