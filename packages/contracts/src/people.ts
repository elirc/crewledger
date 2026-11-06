import { z } from 'zod';
import { daySchema, idSchema, moneySchema, pageQuerySchema, type Page } from './common';

/** For a choice someone has to make, with the words for when they did not. */
const chosenId = (message: string) => z.uuid(message).toLowerCase();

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

export const endReasonSchema = z.enum(
  ['resigned', 'dismissed', 'redundant', 'contract_ended', 'retired', 'other'],
  'Choose a reason',
);
export type EndReason = z.infer<typeof endReasonSchema>;

export const employeePrivateSchema = z.object({
  phone: z.string().nullable(),
  personalEmail: z.string().nullable(),
  address: z.string().nullable(),
  birthDate: z.string().nullable(),
  /** Masked unless the caller may see all of it. */
  nationalId: z.string().nullable(),
  /** The first day someone is not employed any more. */
  endDate: z.string().nullable(),
  /** Left out for the person, and for others who may not record it. */
  endReason: endReasonSchema.nullable().optional(),
});
export type EmployeePrivate = z.infer<typeof employeePrivateSchema>;

export const managerSchema = z.object({ id: idSchema, name: z.string() });

export const employeeProfileSchema = employeeSummarySchema.extend({
  startDate: z.string(),
  manager: managerSchema.nullable(),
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

export const employmentTypeSchema = z.enum(['full_time', 'part_time', 'contractor']);
export type EmploymentType = z.infer<typeof employmentTypeSchema>;

const dates = {
  /** The first day it is true. */
  effectiveFrom: z.string(),
  /** The first day it is not true any more. */
  effectiveTo: z.string().nullable(),
};

export const jobSchema = z.object({
  department: z.object({ id: idSchema, name: z.string() }),
  position: z.object({ id: idSchema, title: z.string() }),
  employmentType: employmentTypeSchema,
  weeklyMinutes: z.number().int(),
});
export type Job = z.infer<typeof jobSchema>;

const payTypeSchema = z.enum(['salaried', 'hourly']);

export const compensationSchema = z.object({
  payType: payTypeSchema,
  /** For a whole year when salaried, for one hour otherwise. */
  rate: moneySchema,
  overtimeEligible: z.boolean(),
});
export type Compensation = z.infer<typeof compensationSchema>;

export const historyQuerySchema = z.strictObject({
  kind: z.enum(['job', 'manager', 'compensation']),
});
export type HistoryQuery = z.infer<typeof historyQuerySchema>;

/**
 * What we believe now, newest first. Days without an entry had none. What is planned, and
 * that an entry is going to end, is only there for people with `employee.read_private`.
 */
export const employeeHistorySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('job'), items: z.array(jobSchema.extend(dates)) }),
  z.object({
    kind: z.literal('manager'),
    items: z.array(z.object({ manager: managerSchema, ...dates })),
  }),
  z.object({ kind: z.literal('compensation'), items: z.array(compensationSchema.extend(dates)) }),
]);
export type EmployeeHistory = z.infer<typeof employeeHistorySchema>;

export const asOfQuerySchema = z.strictObject({ day: daySchema });
export type AsOfQuery = z.infer<typeof asOfQuerySchema>;

/** Null means that there was none on that day, for example before the first day of work. */
export const employeeAsOfSchema = z.object({
  day: z.string(),
  job: jobSchema.nullable(),
  manager: managerSchema.nullable(),
  /** Left out for people who may not see it. */
  compensation: compensationSchema.nullable().optional(),
});
export type EmployeeAsOf = z.infer<typeof employeeAsOfSchema>;

const changedDays = {
  effectiveFrom: daySchema,
  /**
   * The first day the change does not apply to. Null means from then on, and replaces later
   * changes that were entered before.
   */
  effectiveTo: daySchema.nullable(),
};
const endsAfterItStarts = (days: { effectiveFrom: string; effectiveTo: string | null }) =>
  days.effectiveTo === null || days.effectiveTo > days.effectiveFrom;
const endsTooEarly = { path: ['effectiveTo'], message: 'Choose a day after the first one' };

const jobFields = {
  departmentId: chosenId('Choose a department'),
  positionId: chosenId('Choose a position'),
  employmentType: employmentTypeSchema,
  weeklyMinutes: z
    .number()
    .int()
    .min(1, 'Enter the hours in a week')
    .max(7 * 24 * 60, 'A week does not have that many hours'),
};

/** The whole job, because the days it covers may have had several. */
export const jobChangeSchema = z
  .strictObject({ ...changedDays, ...jobFields })
  .refine(endsAfterItStarts, endsTooEarly);
export type JobChange = z.infer<typeof jobChangeSchema>;

export const managerChangeSchema = z
  .strictObject({
    ...changedDays,
    /** Null for someone who reports to nobody. */
    managerId: idSchema.nullable(),
  })
  .refine(endsAfterItStarts, endsTooEarly);
export type ManagerChange = z.infer<typeof managerChangeSchema>;

const personNameSchema = z.string().trim().min(1, 'Enter a name').max(100);

export const hireSchema = z.strictObject({
  firstName: personNameSchema,
  lastName: personNameSchema,
  /** Unique in the company, also among people who have left. */
  workEmail: z.string().trim().toLowerCase().max(254).pipe(z.email('Enter an email address')),
  birthDate: daySchema.nullable(),
  nationalId: z
    .string()
    .regex(/^FAKE-ID-\d{8}$/, 'Use an invented number like FAKE-ID-00000000')
    .nullable(),
  startDate: daySchema,
  job: z.strictObject(jobFields),
  /** Null for someone who reports to nobody. */
  managerId: chosenId('Choose a manager, or that there is none').nullable(),
  compensation: z.strictObject({
    payType: payTypeSchema,
    /** In the currency of the company. For a year when salaried, for one hour otherwise. */
    amountMinor: z.number().int().min(1, 'Enter an amount').max(2_000_000_000),
    overtimeEligible: z.boolean(),
  }),
  /** The account has their work email address and no password. */
  createAccount: z.boolean(),
});
export type Hire = z.infer<typeof hireSchema>;

export const terminationSchema = z.strictObject({
  /** The day after the last one worked, so the first day someone is not employed any more. */
  endDate: daySchema,
  reason: endReasonSchema,
});
export type Termination = z.infer<typeof terminationSchema>;

export const updateBankAccountSchema = z.strictObject({
  /** Goes into the bank file, where a line break would start another payment. */
  holder: z
    .string()
    .trim()
    .min(1, 'Enter the name on the account')
    .max(100, 'Use at most 100 characters')
    .regex(/^\P{Cc}*$/u, 'Leave out line breaks and tabs'),
  number: z.string().regex(/^TEST-\d{8}$/, 'Use an invented number like TEST-00000000'),
});
export type UpdateBankAccount = z.infer<typeof updateBankAccountSchema>;

export const bankAccountSchema = z.object({
  /** Null until someone has entered one. */
  account: z
    .object({
      holder: z.string(),
      /** Only payroll admins get all of it. The person sees the last four characters. */
      number: z.string(),
    })
    .nullable(),
});
export type BankAccountDetails = z.infer<typeof bankAccountSchema>;
