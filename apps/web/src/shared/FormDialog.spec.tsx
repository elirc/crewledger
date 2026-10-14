import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderRoute } from '../../test/render';
import { FormDialog } from './FormDialog';

describe('a dialog with a form', () => {
  it('cannot be cancelled while it is saving, and closes after', async () => {
    let finish = () => {};
    const save = () => new Promise<void>((resolve) => (finish = resolve));
    const onClose = jest.fn();
    const element = <FormDialog title="Rename" action="Rename" save={save} onClose={onClose} />;
    renderRoute('/', [{ path: '/', element }]);
    await userEvent.click(await screen.findByRole('button', { name: 'Rename' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled());
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(onClose).not.toHaveBeenCalled();
    finish();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });
});
