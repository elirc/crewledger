import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';

/**
 * Asks for something before the page behind it can be used again. Render it to open it, and
 * stop rendering it to close it. The browser keeps the focus inside and puts it back after.
 *
 * Mark the control that should have the focus at the start with `data-autofocus`. Otherwise it
 * is the first one. For something that cannot be undone, mark the button that does nothing.
 */
export function Dialog({
  title,
  busy = false,
  onClose,
  children,
}: {
  title: string;
  /** Escape does nothing while something is being saved. It would not stop it. */
  busy?: boolean;
  /** Escape was pressed. Clicking beside it does nothing, so nobody loses what they typed. */
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    element.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => {
      // While it is still in the page, or the browser does not put the focus back.
      element.close();
      // The button that opened it can be gone, for example with the row that was archived.
      const focused = document.activeElement;
      if (focused === document.body || element.contains(focused)) {
        document.getElementById('main')?.focus({ preventScroll: true });
      }
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className="dialog"
      aria-labelledby={id}
      onCancel={(event) => {
        // A file input inside it sends this event too.
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        if (!busy) onClose();
      }}
      // The browser may close it without asking when Escape is pressed again.
      onClose={(event) => {
        const { target, currentTarget } = event;
        if (target !== currentTarget || currentTarget.open) return;
        if (busy) currentTarget.showModal();
        else onClose();
      }}
    >
      <h2 id={id}>{title}</h2>
      {children}
    </dialog>
  );
}
