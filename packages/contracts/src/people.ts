import { z } from 'zod';
import { idSchema, pageQuerySchema, type Page } from './common';

/** Decided by the start and end date on the company's current day. */
export const employmentStatusSchema = z.enum(['active', 'starting', 'left']);
export type EmploymentStatus = z.infer<typeof employmentStatusSchema>;

export const employeeListQuerySchema = z.strictObject({
  ...pageQuerySchema.shape,
  cursor: idSchema.optional(),
  /** Words from a name, an employee number or a work email address. */
  q: z.string().trim().max(100).optional(),
  /** Includes the departments below it. */
  departmentId: idSchema.optional(),
  status: employmentStatusSchema.optional(),
});
export type EmployeeListQuery = z.infer<typeof employeeListQuerySchema>;

/** What everyone in the company may know about a colleague. */
export const employeeSummarySchema = z.object({
  id: idSchema,
  number: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  workEmail: z.string(),
  status: employmentStatusSchema,
  positionTitle: z.string().nullable(),
  departmentName: z.string().nullable(),
});
export type EmployeeSummary = z.infer<typeof employeeSummarySchema>;
export type EmployeePage = Page<EmployeeSummary>;
