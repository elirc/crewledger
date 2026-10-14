import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { useEffect } from 'react';
import { NavLink } from 'react-router';
import { ApiError } from './api';

export function Button({
  variant = 'primary',
  busy = false,
  onClick,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  /** `quiet` is for several small actions next to each other, such as in a table. */
  variant?: 'primary' | 'secondary' | 'danger' | 'quiet';
  /** Something is on its way because of it. Until then, pressing it again does nothing. */
  busy?: boolean;
}) {
  return (
    <button
      type="button"
      {...rest}
      className={`button button--${variant}`}
      // Not `disabled`. The browser would take the focus away from it, and nothing would have it.
      aria-disabled={busy || undefined}
      aria-busy={busy || undefined}
      onClick={(event) => {
        if (busy) event.preventDefault();
        else onClick?.(event);
      }}
    >
      {children}
    </button>
  );
}

/** An email address that breaks after the @ when it is too long, and not inside a word. */
export function EmailAddress({ children }: { children: string }) {
  const at = children.indexOf('@') + 1;
  return (
    <>
      {children.slice(0, at)}
      <wbr />
      {children.slice(at)}
    </>
  );
}

/** The heading of a page, and its name in the browser's tab and history. */
export function PageHeader({
  title,
  lead,
  children,
}: {
  title: string;
  lead?: ReactNode;
  /** Buttons for what someone can do on this page. */
  children?: ReactNode;
}) {
  useEffect(() => {
    document.title = `${title} · Crewledger`;
  }, [title]);
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {lead && <p className="lead">{lead}</p>}
      </div>
      {children && <div className="page-header__actions">{children}</div>}
    </div>
  );
}

/** Each tab is a page of its own, so it can be linked to, reloaded and left with Back. */
export function Tabs({ label, tabs }: { label: string; tabs: { to: string; label: string }[] }) {
  return (
    <nav className="tabs" aria-label={label}>
      {tabs.map((tab) => (
        <NavLink key={tab.to} to={tab.to} end>
          {tab.label}
        </NavLink>
      ))}
    </nav>
  );
}

/** A short state, such as "Waiting". The words have to say it, the colour only helps. */
export function Badge({
  tone = 'neutral',
  children,
}: {
  tone?: 'neutral' | 'good' | 'warning' | 'bad';
  children: ReactNode;
}) {
  return <span className={`badge badge--${tone}`}>{children}</span>;
}

export function Loading({ label = 'Loading' }: { label?: string }) {
  return (
    <p className="muted" role="status">
      {label}…
    </p>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <h2>{title}</h2>
      {children}
    </div>
  );
}

export function ErrorMessage({
  error,
  retry,
  children,
}: {
  error: unknown;
  retry?: () => void;
  children?: ReactNode;
}) {
  const message = error instanceof ApiError ? error.message : 'Something went wrong.';
  return (
    <div className="alert" role="alert">
      <p>{message}</p>
      {children}
      {retry && (
        <Button variant="secondary" onClick={retry}>
          Try again
        </Button>
      )}
    </div>
  );
}
