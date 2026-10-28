import type { Me } from '@crewledger/contracts';
import {
  MutationCache,
  notifyManager,
  QueryCache,
  QueryClient,
  type Query,
} from '@tanstack/react-query';
import { ApiError, isSignedOut } from './api';
import { meQuery } from './me';

type AnyQuery = Pick<Query, 'queryKey'>;
const isMe = (query: AnyQuery) => query.queryKey.length === 1 && query.queryKey[0] === 'me';

export function createQueryClient() {
  /**
   * Whose data is in the cache. Another person can sign in without this tab doing anything,
   * for example from a second tab, and must not see what the last one loaded. So this belongs
   * to the answer to "who am I?" and not to a button. It runs before a page hears the answer.
   */
  let owner: string | null = null;
  const belongsTo = (userId: string | null) => {
    if (owner !== userId) {
      client.removeQueries({ predicate: (query) => !isMe(query) });
    }
    owner = userId;
  };

  // A session can end while a page is open. Asking again who is signed in shows the sign-in page.
  const checkSession = (error: unknown) => {
    if (isSignedOut(error)) void client.invalidateQueries({ queryKey: meQuery.queryKey });
  };

  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({
      onSuccess: (data, query) => {
        if (isMe(query)) belongsTo((data as Me).user.id);
      },
      onError: (error, query) => {
        if (!isMe(query)) checkSession(error);
        else if (isSignedOut(error)) belongsTo(null);
      },
    }),
    mutationCache: new MutationCache({ onError: checkSession }),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        // Asking again does not help when the answer was "no".
        retry: (count, error) => count < 2 && !(error instanceof ApiError && error.status < 500),
      },
      // Without a connection, say so. Otherwise it waits without a word, and is sent later, when
      // nobody expects it any more.
      mutations: { networkMode: 'always' },
    },
  });
  return client;
}

/**
 * React Query has new data before it tells the page, which it does in a timer. Whatever has to
 * come after the page shows the data can wait for this, after the request itself. If a dialog
 * closed in between, the button that opened it would still be there and get the focus, and then
 * the page would take both away. This waits in the same line of timers, so the page is first.
 */
export const pageHasHeard = () => new Promise<void>((resolve) => notifyManager.schedule(resolve));
