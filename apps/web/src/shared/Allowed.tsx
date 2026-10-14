import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { can, useMe } from './me';
import { navigation } from './navigation';
import { PageHeader } from './ui';

/**
 * For a page that only some people may use. It asks for the permission that the navigation has
 * for `page`, so the two cannot disagree. The API refuses the others anyway, this is kinder.
 */
export function Allowed({ page, children }: { page: string; children: ReactNode }) {
  const me = useMe();
  const item = navigation.find(({ to }) => to === page);
  if (!item) throw new Error(`${page} is not in the navigation`);
  if (can(me, item.permission)) return children;
  return (
    <>
      <PageHeader title="You do not have access to this page" />
      <p>
        <Link to="/">Go to the home page</Link>
      </p>
    </>
  );
}
