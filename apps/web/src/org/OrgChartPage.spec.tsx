import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockApi, renderRoute } from '../../test/render';

const marta = {
  id: 'marta',
  name: 'Marta Lindgren',
  positionTitle: 'Managing director',
  departmentName: 'Leadership',
  directReports: 1,
};
const hana = {
  id: 'hana',
  name: 'Hana Brook',
  positionTitle: 'Warehouse lead',
  departmentName: 'Warehouse',
  directReports: 0,
};

describe('org chart page', () => {
  it('asks for the next level only when someone opens it', async () => {
    const calls = mockApi({
      'GET /api/app/org/chart': ({ query }: { query: URLSearchParams }) => ({
        status: 200,
        body: { items: query.get('managerId') === 'marta' ? [hana] : [marta] },
      }),
    });
    renderRoute('/org');
    const button = await screen.findByRole('button', { name: 'Show 1 report of Marta Lindgren' });
    expect(screen.getByText('Managing director, Leadership')).toBeInTheDocument();
    expect(calls).toHaveLength(1);

    await userEvent.click(button);
    const reports = await screen.findByRole('list', { name: 'Reports of Marta Lindgren' });
    expect(within(reports).getByText('Hana Brook')).toBeInTheDocument();
    expect(within(reports).queryByRole('button')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Hide 1 report of Marta Lindgren' }));
    expect(screen.queryByText('Hana Brook')).not.toBeInTheDocument();
  });

  it('says so when the company is empty', async () => {
    mockApi({ 'GET /api/app/org/chart': { items: [] } });
    renderRoute('/org');
    expect(await screen.findByText('Nobody works here yet')).toBeInTheDocument();
  });

  it('shows what went wrong and offers to try again', async () => {
    mockApi({
      'GET /api/app/org/chart': () => ({ status: 401, body: { detail: 'Sign in to continue' } }),
    });
    renderRoute('/org');
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign in to continue');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
