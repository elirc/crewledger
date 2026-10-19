import type { PositionList } from '@crewledger/contracts';
import { queryOptions } from '@tanstack/react-query';
import { api } from '../shared/api';

export const positionsQuery = queryOptions({
  queryKey: ['org', 'positions'],
  queryFn: ({ signal }) => api<PositionList>('/api/app/org/positions', { signal }),
});
