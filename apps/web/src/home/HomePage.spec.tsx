import { screen } from '@testing-library/react';
import { mockApi, renderRoute } from '../../test/render';

describe('home page', () => {
  it('says whether the services behind it are running', async () => {
    mockApi({ 'GET /health/ready': { status: 'ok', checks: {} } });
    renderRoute('/');
    expect(await screen.findByText('Everything is running.')).toBeInTheDocument();
  });

  it('offers to try again when the API cannot be reached', async () => {
    mockApi({ 'GET /health/ready': () => ({ status: 400, body: { detail: 'Not now' } }) });
    renderRoute('/');
    expect(await screen.findByRole('alert')).toHaveTextContent('Not now');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
