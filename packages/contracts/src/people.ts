import { z } from 'zod';
import { idSchema, moneySchema, pageQuerySchema, type Page } from './common';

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

export const employeePrivateSchema = z.object({
  phone: z.string().nullable(),
  personalEmail: z.string().nullable(),
  address: z.string().nullable(),
  birthDate: z.string().nullable(),
  /** Masked unless the caller may see all of it. */
  nationalId: z.string().nullable(),
  endDate: z.string().nullable(),
});
export type EmployeePrivate = z.infer<typeof employeePrivateSchema>;

export const employeeProfileSchema = employeeSummarySchema.extend({
  startDate: z.string(),
  manager: z.object({ id: idSchema, name: z.string() }).nullable(),
  /** Left out for people who may not see it. */
  private: employeePrivateSchema.optional(),
  isSelf: z.boolean(),
  canUpdateContact: z.boolean(),
});
export type EmployeeProfile = z.infer<typeof employeeProfileSchema>;

/** Leave a field out to keep it, send null to clear it. */
export const contactDetailsSchema = z
  .strictObject({
    phone: z
      .string()
      .trim()
      .regex(/^\+?[\d\s().-]{5,30}$/, 'Use digits, spaces and an optional + in front')
      .nullable(),
    personalEmail: z.string().trim().max(254).pipe(z.email('Enter an email address')).nullable(),
    address: z.string().trim().min(1, 'Enter an address').max(300).nullable(),
  })
  .partial()
  .refine((fields) => Object.keys(fields).length > 0, 'Send at least one field');
export type ContactDetails = z.infer<typeof contactDetailsSchema>;

export const compensationSchema = z.object({
  payType: z.enum(['salaried', 'hourly']),
  /** For a whole year when salaried, for one hour otherwise. */
  rate: moneySchema,
  overtimeEligible: z.boolean(),
  reason: z.string(),
});
export type Compensation = z.infer<typeof compensationSchema>;
