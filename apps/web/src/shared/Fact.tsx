import type { ReactNode } from 'react';

/** One line in a `<dl className="facts">`. */
export function Fact({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children || <span className="muted">Not set</span>}</dd>
    </div>
  );
}
