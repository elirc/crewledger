import { z } from 'zod';
import { idSchema } from './common';

const nameSchema = z.string().trim().min(1, 'Enter a name').max(120);

/** Short and stable, for imports, exports and reports. */
const codeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9-]{1,20}$/, 'Use up to 20 letters, digits and dashes');

export const departmentSchema = z.object({
  id: idSchema,
  parentId: idSchema.nullable(),
  code: z.string(),
  name: z.string(),
});
export type Department = z.infer<typeof departmentSchema>;

export interface DepartmentNode extends Department {
  /**
   * The caller may rename it, and add to what is inside. Moving or archiving it changes its
   * parent as well, so that takes the same for the parent, or for the whole company at the top.
   */
  canUpdate: boolean;
  children: DepartmentNode[];
}
export interface DepartmentTree {
  items: DepartmentNode[];
}

export const createDepartmentSchema = z.strictObject({
  code: codeSchema,
  name: nameSchema,
  /** Null puts it at the top of the company. */
  parentId: idSchema.nullable(),
});
export type CreateDepartment = z.infer<typeof createDepartmentSchema>;

export const renameDepartmentSchema = z.strictObject({ name: nameSchema });
export type RenameDepartment = z.infer<typeof renameDepartmentSchema>;

export const moveDepartmentSchema = z.strictObject({ parentId: idSchema.nullable() });
export type MoveDepartment = z.infer<typeof moveDepartmentSchema>;

export const positionSchema = z.object({ id: idSchema, code: z.string(), title: z.string() });
export type Position = z.infer<typeof positionSchema>;

export interface PositionList {
  items: Position[];
}

export const createPositionSchema = z.strictObject({ code: codeSchema, title: nameSchema });
export type CreatePosition = z.infer<typeof createPositionSchema>;

export const renamePositionSchema = z.strictObject({ title: nameSchema });
export type RenamePosition = z.infer<typeof renamePositionSchema>;

export const orgChartQuerySchema = z.strictObject({ managerId: idSchema.optional() });
export type OrgChartQuery = z.infer<typeof orgChartQuerySchema>;

/** Everyone in the company can open the chart, so nothing private belongs here. */
export const orgChartEntrySchema = z.object({
  id: idSchema,
  name: z.string(),
  positionTitle: z.string().nullable(),
  departmentName: z.string().nullable(),
  directReports: z.number().int(),
});
export type OrgChartEntry = z.infer<typeof orgChartEntrySchema>;

export interface OrgChartLevel {
  items: OrgChartEntry[];
}
