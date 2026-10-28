import { notifyManager, useMutation } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Dialog } from './Dialog';
import { Form } from './form';
import { Button } from './ui';

/**
 * One change in a dialog. It closes when the change is saved, and stays open with the message
 * when the API refuses it. Nobody can cancel while it is being saved, because that would only
 * look as if it stopped the change.
 */
export function FormDialog({
  title,
  action,
  danger = false,
  save,
  onClose,
  children,
}: {
  title: string;
  /** What the button says, such as "Rename". */
  action: string;
  /** For what is hard to undo. The focus starts on Cancel. */
  danger?: boolean;
  /**
   * Resolve when the page behind is up to date as well. A button that opened this and is gone
   * afterwards can then not get the focus back.
   */
  save: (values: FormData) => Promise<unknown>;
  onClose: () => void;
  children?: ReactNode;
}) {
  const change = useMutation({
    mutationFn: async (values: FormData) => {
      await save(values);
      await pageHasHeard();
    },
  });
  return (
    <Dialog title={title} busy={change.isPending} onClose={onClose}>
      {/* As an option of `mutate`, it does not run any more when someone has left the page. */}
      <Form
        error={change.error}
        onSubmit={(values) => change.mutate(values, { onSuccess: onClose })}
      >
        {children}
        <div className="form-actions">
          <Button type="submit" variant={danger ? 'danger' : 'primary'} busy={change.isPending}>
            {action}
          </Button>
          <Button
            variant="secondary"
            disabled={change.isPending}
            onClick={onClose}
            data-autofocus={danger || undefined}
          >
            Cancel
          </Button>
        </div>
      </Form>
    </Dialog>
  );
}

/**
 * React Query has the new data before it tells the page, which it does in a timer. If the dialog
 * closes in between, the button that opened it is still there and gets the focus, and then the
 * page takes both away. This waits in the same line of timers, so it is always after the page.
 */
const pageHasHeard = () => new Promise<void>((resolve) => notifyManager.schedule(resolve));
