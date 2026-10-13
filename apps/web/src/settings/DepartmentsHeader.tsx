import type { ReactNode } from 'react';
import { PageHeader, Tabs } from '../shared/ui';

/** Departments and positions belong together, so they share a place in the navigation. */
export function DepartmentsHeader({ children }: { children?: ReactNode }) {
  return (
    <>
      <PageHeader title="Departments and positions">{children}</PageHeader>
      <Tabs
        label="Departments and positions"
        tabs={[
          { to: '/settings/departments', label: 'Departments' },
          { to: '/settings/departments/positions', label: 'Positions' },
        ]}
      />
    </>
  );
}
