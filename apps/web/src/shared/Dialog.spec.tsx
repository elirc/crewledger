import { fireEvent, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { Dialog } from './Dialog';

describe('a dialog', () => {
  it('is open while it is shown, and has its title as its name', () => {
    render(
      <StrictMode>
        <Dialog title="Archive Warehouse?" onClose={() => {}}>
          <button>Delete</button>
          <button data-autofocus>Keep</button>
        </Dialog>
      </StrictMode>,
    );
    expect(screen.getByRole('dialog', { name: 'Archive Warehouse?' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Keep' })).toHaveFocus();
  });

  it('asks to be closed on Escape, but not for what a file input inside it sends', () => {
    const onClose = jest.fn();
    render(
      <Dialog title="Upload" onClose={onClose}>
        <input type="file" aria-label="File" />
      </Dialog>,
    );
    const cancel = () => new Event('cancel', { bubbles: true, cancelable: true });
    fireEvent(screen.getByLabelText('File'), cancel());
    expect(onClose).not.toHaveBeenCalled();
    fireEvent(screen.getByRole('dialog'), cancel());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('notices when the browser closed it by itself', () => {
    const onClose = jest.fn();
    render(
      <Dialog title="Upload" onClose={onClose}>
        <p>Text</p>
      </Dialog>,
    );
    const dialog = screen.getByRole<HTMLDialogElement>('dialog');
    fireEvent(dialog, new Event('close'));
    expect(onClose).not.toHaveBeenCalled();
    dialog.close();
    fireEvent(dialog, new Event('close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('stays open while something is being saved, however hard someone tries', () => {
    const onClose = jest.fn();
    render(
      <Dialog title="Archive" busy onClose={onClose}>
        <p>Text</p>
      </Dialog>,
    );
    const dialog = screen.getByRole<HTMLDialogElement>('dialog');
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    dialog.close();
    fireEvent(dialog, new Event('close'));
    expect(onClose).not.toHaveBeenCalled();
    expect(dialog.open).toBe(true);
  });
});
