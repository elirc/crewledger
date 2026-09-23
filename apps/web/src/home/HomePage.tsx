import type { Health } from '@crewledger/contracts';
import { useQuery } from '@tanstack/react-query';
import { api } from '../shared/api';
import { ErrorMessage, Loading } from '../shared/ui';

/** Placeholder until sign-in lands. It proves that the web app can reach the API. */
export function HomePage() {
  const health = useQuery({
    queryKey: ['health'],
    queryFn: ({ signal }) => api<Health>('/health/ready', { signal }),
  });
  return (
    <>
      <h1>People and pay, in one place</h1>
      {health.isPending && <Loading />}
      {health.isError && <ErrorMessage error={health.error} retry={() => void health.refetch()} />}
      {health.data && (
        <p role="status">
          {health.data.status === 'ok' ? 'Everything is running.' : 'Some services are down.'}
        </p>
      )}
    </>
  );
}
