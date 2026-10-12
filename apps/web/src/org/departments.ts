import type { DepartmentNode, DepartmentTree } from '@crewledger/contracts';
import { queryOptions } from '@tanstack/react-query';
import { api } from '../shared/api';

export const departmentsQuery = queryOptions({
  queryKey: ['org', 'departments'],
  queryFn: ({ signal }) => api<DepartmentTree>('/api/app/org/departments', { signal }),
});

/** A tree as a list, for a select or a group of checkboxes. */
export function outline(
  nodes: DepartmentNode[],
  depth = 0,
): { department: DepartmentNode; depth: number }[] {
  return nodes.flatMap((department) => [
    { department, depth },
    ...outline(department.children, depth + 1),
  ]);
}

/** An `<option>` cannot be indented with CSS. */
export const indented = (name: string, depth: number) => `${'\u2003'.repeat(depth)}${name}`;
