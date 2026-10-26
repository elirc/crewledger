import type { ApprovalBox, ApprovalDelegationList, ApprovalPage } from '@crewledger/contracts';
import { queryOptions } from '@tanstack/react-query';
import { api } from '../shared/api';

export const boxQuery = (box: ApprovalBox, cursor?: string) =>
  queryOptions({
    queryKey: ['approvals', box, cursor],
    queryFn: ({ signal }) =>
      api<ApprovalPage>('/api/app/approvals', { query: { box, cursor }, signal }),
  });

export const delegationsQuery = queryOptions({
  queryKey: ['approval-delegations'],
  queryFn: ({ signal }) => api<ApprovalDelegationList>('/api/app/approval-delegations', { signal }),
});
