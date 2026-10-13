import { useMutation } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Dialog } from './Dialog';
import { Form } from './form';
import { Button } from './ui';

/**
 * One change in a dialog. It closes when the change is saved, and stays open with the message
 * when the API refuses it.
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
  const change = useMutation({ mutationFn: save, onSuccess: onClose });
  return (
    <Dialog title={title} onClose={onClose}>
      <Form error={change.error} onSubmit={(values) => change.mutate(values)}>
        {children}
        <div className="form-actions">
          <Button type="submit" variant={danger ? 'danger' : 'primary'} busy={change.isPending}>
            {action}
          </Button>
          <Button variant="secondary" onClick={onClose} data-autofocus={danger || undefined}>
            Cancel
          </Button>
        </div>
      </Form>
    </Dialog>
  );
}
