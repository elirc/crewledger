import type { EmployeeAsOf, EmployeeHistory } from '@crewledger/contracts';
import { queryOptions, useQueryClient } from '@tanstack/react-query';
import { api } from '../shared/api';

export type HistoryKind = EmployeeHistory['kind'];
export type Entry<K extends HistoryKind> = Extract<EmployeeHistory, { kind: K }>['items'][number];

export const historyQuery = <K extends HistoryKind>(id: string, kind: K) =>
  queryOptions({
    queryKey: ['employees', id, 'history', kind],
    queryFn: ({ signal }) =>
      api<{ items: Entry<K>[] }>(`/api/app/employees/${id}/history`, { query: { kind }, signal }),
  });

export const asOfQuery = (id: string, day: string) =>
  queryOptions({
    queryKey: ['employees', id, 'as-of', day],
    queryFn: ({ signal }) =>
      api<EmployeeAsOf>(`/api/app/employees/${id}/as-of`, { query: { day }, signal }),
  });

/** For after a change to someone's employment. Jobs and managers are in the org chart too. */
export function useReloadPeople() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all(
      [['employees'], ['org']].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    );
}
