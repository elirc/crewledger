import type { Me } from '@crewledger/contracts';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { api, isSignedOut } from './api';
import { signInPath } from './next';
import { ErrorMessage, Loading } from './ui';

export const meQuery = queryOptions({
  queryKey: ['me'] as const,
  queryFn: ({ signal }) => api<Me>('/api/app/me', { signal }),
  // Someone may have signed out, or in as another person, in the tab they come from.
  refetchOnWindowFocus: 'always',
});

const MeContext = createContext<Me | null>(null);

/** Sends guests to the sign-in page, and tells everything inside it who is signed in. */
export function SignedIn({ children }: { children: ReactNode }) {
  const me = useQuery(meQuery);
  const here = useLocation();
  const { refetch } = me;
  useEffect(() => {
    // Two windows next to each other are both visible all the time, so `refetchOnWindowFocus`
    // does not notice when someone goes from one to the other.
    const ask = () => void refetch({ cancelRefetch: false });
    window.addEventListener('focus', ask);
    return () => window.removeEventListener('focus', ask);
  }, [refetch]);
  // Also when we still know who it was. Then the session ended while the page was open.
  if (isSignedOut(me.error)) return <Navigate to={signInPath(here)} replace />;
  if (me.data) {
    // The key makes every page start again when it is another person. See `createQueryClient`.
    return (
      <MeContext key={me.data.user.id} value={me.data}>
        {children}
      </MeContext>
    );
  }
  return (
    <main className="container">
      {me.isError ? <ErrorMessage error={me.error} retry={() => void me.refetch()} /> : <Loading />}
    </main>
  );
}

/** The person who is signed in. Works on every page inside `SignedIn`. */
export function useMe(): Me {
  const me = useContext(MeContext);
  if (!me) throw new Error('useMe() needs <SignedIn> around it');
  return me;
}

/**
 * True when someone holds a permission for at least one record in their company, or in the
 * `scope` that you ask for. Use it to decide what to show. The API decides again, for the
 * record that is really asked for.
 *
 * System administrators hold a few for every company, but have none of their own. Pages that
 * are about "my company" do not work for them, so for them this is false.
 */
export function can(me: Me, permission: string, scope?: Scope): boolean {
  const scopes = me.permissions[permission] ?? [];
  return me.company !== null && (scope ? scopes.includes(scope) : scopes.length > 0);
}

type Scope = Me['permissions'][string][number];
