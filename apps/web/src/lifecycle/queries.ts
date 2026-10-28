import type {
  ChecklistDetails,
  ChecklistQuery,
  EmployeeDocumentList,
  Page,
} from '@crewledger/contracts';
import { queryOptions } from '@tanstack/react-query';
import { api } from '../shared/api';

export const documentsQuery = (employeeId: string) =>
  queryOptions({
    queryKey: ['employees', employeeId, 'documents'],
    queryFn: ({ signal }) =>
      api<EmployeeDocumentList>(`/api/app/employees/${employeeId}/documents`, { signal }),
  });

export type ChecklistBox = ChecklistQuery['box'];

export const checklistsKey = ['checklists'];

export const checklistsQuery = (box: ChecklistBox, cursor?: string) =>
  queryOptions({
    queryKey: [...checklistsKey, box, cursor],
    queryFn: ({ signal }) =>
      api<Page<ChecklistDetails>>('/api/app/checklists', { query: { box, cursor }, signal }),
  });
