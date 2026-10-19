import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { can, useMe } from './me';
import { navigation } from './navigation';
import { PageHeader } from './ui';

/**
 * For a page that only some people may use. With `page`, it asks for the permission that the
 * navigation has for it, so the two cannot disagree. A page that is not in the navigation names
 * its own. The API refuses the others anyway, this is kinder.
 */
export function Allowed({
  children,
  ...needs
}: ({ page: string } | { permission: string }) & { children: ReactNode }) {
  const me = useMe();
  if (can(me, 'permission' in needs ? needs.permission : permissionFor(needs.page))) {
    return children;
  }
  return (
    <>
      <PageHeader title="You do not have access to this page" />
      <p>
        <Link to="/">Go to the home page</Link>
      </p>
    </>
  );
}

function permissionFor(page: string): string {
  const item = navigation.find(({ to }) => to === page);
  if (!item) throw new Error(`${page} is not in the navigation`);
  return item.permission;
}
