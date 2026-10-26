import { Outlet } from 'react-router';
import { PageHeader, Tabs } from '../shared/ui';

export function ApprovalsLayout() {
  return (
    <>
      <PageHeader title="Approvals" />
      <Tabs
        label="Approvals"
        tabs={[
          { to: '/approvals', label: 'Waiting for you' },
          { to: '/approvals/sent', label: 'Sent' },
          { to: '/approvals/done', label: 'Done' },
          { to: '/approvals/stand-ins', label: 'Stand-ins' },
        ]}
      />
      <Outlet />
    </>
  );
}
