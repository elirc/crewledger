import { screen, within } from '@testing-library/react';
import { meAs, mockApi, renderRoute } from '../../test/render';

describe('home page', () => {
  it('greets the person and leads to the pages they may use', async () => {
    mockApi({ 'GET /api/app/me': meAs('employee') });
    renderRoute('/');
    expect(await screen.findByRole('heading', { name: 'Hello, Petra Vance' })).toBeInTheDocument();
    expect(screen.getByText('Fernhill Foods, 9 Oct 2026')).toBeInTheDocument();
    expect(document.title).toBe('Hello, Petra Vance · Crewledger');
    const main = within(screen.getByRole('main'));
    expect(main.getByRole('link', { name: 'People' })).toHaveAttribute('href', '/people');
    expect(main.getByRole('link', { name: 'Org chart' })).toHaveAttribute('href', '/org');
  });

  it('tells a system administrator that there is nothing for them yet', async () => {
    mockApi({ 'GET /api/app/me': meAs('system_admin') });
    renderRoute('/');
    expect(await screen.findByText(/Nothing here yet/)).toBeInTheDocument();
    expect(within(screen.getByRole('main')).queryByRole('link')).not.toBeInTheDocument();
  });
});
