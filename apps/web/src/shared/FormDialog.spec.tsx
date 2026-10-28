import { onlineManager, useQuery, useQueryClient } from '@tanstack/react-query';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderRoute } from '../../test/render';
import { ApiError } from './api';
import { FormDialog } from './FormDialog';

describe('a dialog with a form', () => {
  it('cannot be cancelled while it is saving, and closes after', async () => {
    let finish = () => {};
    const save = jest.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const onClose = jest.fn();
    const element = <FormDialog title="Rename" action="Rename" save={save} onClose={onClose} />;
    renderRoute('/', [{ path: '/', element }]);
    const rename = await screen.findByRole('button', { name: 'Rename' });
    await userEvent.click(rename);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled());
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(onClose).not.toHaveBeenCalled();
    // It keeps the focus, but does not send the change again.
    expect(rename).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(save).toHaveBeenCalledTimes(1);
    finish();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('closes when the page behind shows the change, and not before', async () => {
    let state = 'works here';
    const behind: (string | null)[] = [];
    function Page() {
      const queryClient = useQueryClient();
      const queryKey = ['state'];
      const { data } = useQuery({ queryKey, queryFn: async () => state });
      return (
        <>
          <p data-testid="behind">{data}</p>
          <FormDialog
            title="Leave"
            action="Leave"
            save={async () => {
              state = 'has left';
              await queryClient.invalidateQueries({ queryKey });
            }}
            onClose={() => behind.push(screen.getByTestId('behind').textContent)}
          />
        </>
      );
    }
    renderRoute('/', [{ path: '/', element: <Page /> }]);
    await screen.findByText('works here');
    await userEvent.click(screen.getByRole('button', { name: 'Leave' }));
    await waitFor(() => expect(behind).toEqual(['has left']));
  });

  it('says so without a connection, and can be left', async () => {
    onlineManager.setOnline(false);
    try {
      const save = async () => {
        throw new ApiError(0, 'unreachable', 'No connection');
      };
      const element = <FormDialog title="Rename" action="Rename" save={save} onClose={() => {}} />;
      renderRoute('/', [{ path: '/', element }]);
      await userEvent.click(await screen.findByRole('button', { name: 'Rename' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('No connection');
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
    } finally {
      onlineManager.setOnline(true);
    }
  });
});
