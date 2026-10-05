import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderRoute } from '../../test/render';
import { DataTable, Pager } from './DataTable';

const rows = [
  { id: 1, name: 'Petra', days: 12 },
  { id: 2, name: 'Luis', days: 3 },
];

it('names every row by its first column, and every value by its header', () => {
  renderRoute('/', [
    {
      path: '/',
      element: (
        <DataTable
          label="Days left"
          rows={rows}
          rowKey={(row) => row.id}
          columns={[
            { header: 'Name', render: (row) => row.name },
            { header: 'Days', render: (row) => row.days, align: 'end' },
          ]}
        />
      ),
    },
  ]);
  const table = within(screen.getByRole('table', { name: 'Days left' }));
  expect(table.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
    'Name',
    'Days',
  ]);
  const luis = within(table.getByRole('row', { name: /Luis/ }));
  expect(luis.getByRole('rowheader')).toHaveTextContent('Luis');
  expect(luis.getByRole('cell')).toHaveTextContent('3');
  expect(luis.getByRole('cell')).toHaveAttribute('data-label', 'Days');
});

describe('the pager', () => {
  const pages = (nextCursor: string | null) => [
    { path: '/people', element: <Pager label="Pages of people" nextCursor={nextCursor} /> },
  ];

  it('goes on without losing the filters', async () => {
    const { router } = renderRoute('/people?q=pe%26tra', pages('petra'));
    expect(screen.queryByRole('link', { name: 'First page' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: 'Next page' }));
    expect(router.state.location.search).toBe('?q=pe%26tra&cursor=petra');
    await userEvent.click(await screen.findByRole('link', { name: 'First page' }));
    expect(router.state.location.search).toBe('?q=pe%26tra');
  });

  it('goes back to an address without a question mark', () => {
    renderRoute('/people?cursor=petra', pages(null));
    expect(screen.getByRole('link', { name: 'First page' })).toHaveAttribute('href', '/people');
    expect(screen.queryByRole('link', { name: 'Next page' })).not.toBeInTheDocument();
  });

  it('is not there when everything fits on one page', () => {
    renderRoute('/people', pages(null));
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });
});
