import { useQuery } from '@tanstack/react-query';
import { boxQuery } from './queries';

/**
 * How much waits for the reader. It counts the first page of the list, which is the same request
 * that the list makes, and says `24+` when there is more. If it fails, it says nothing: the list
 * itself has the message.
 */
export function WaitingCount() {
  const { data } = useQuery({ ...boxQuery('waiting'), refetchInterval: 60_000 });
  if (!data || data.items.length === 0) return null;
  return (
    <>
      {' '}
      <span className="count">
        {data.items.length}
        {data.nextCursor && '+'}
        <span className="visually-hidden"> waiting for you</span>
      </span>
    </>
  );
}
