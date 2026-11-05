import { z } from 'zod';
import { daySchema, idSchema, pageQuerySchema, type Page } from './common';

/** All the minutes of a leap year, so that a typo stops here. */
const MAX_MINUTES = 366 * 24 * 60;

export const leavePolicySchema = z.strictObject({
  /** For someone who works 40 hours a week. Others get their share. */
  minutesPerYear: z.number().int().min(0).max(MAX_MINUTES),
  /** A twelfth after every month. Otherwise the whole year at its start. */
  accruesMonthly: z.boolean(),
  /** The most that someone keeps when a year ends. Null keeps everything. */
  carryOverLimitMinutes: z.number().int().min(0).max(MAX_MINUTES).nullable(),
  /** Whether people may ask for more than they have. */
  allowsNegative: z.boolean(),
});
export type LeavePolicyDetails = z.infer<typeof leavePolicySchema>;

const nameSchema = z.string().trim().min(1, 'Enter a name').max(60, 'Use at most 60 characters');

export const createLeaveTypeSchema = z.strictObject({
  name: nameSchema,
  /** Cannot be changed later, because pay of earlier periods depends on it. */
  paid: z.boolean(),
  policy: leavePolicySchema,
});
export type CreateLeaveType = z.infer<typeof createLeaveTypeSchema>;

/** A new policy counts for what is earned from then on. Balances stay as they are. */
export const updateLeaveTypeSchema = createLeaveTypeSchema.omit({ paid: true });
export type UpdateLeaveType = z.infer<typeof updateLeaveTypeSchema>;

export const leaveTypeSchema = z.object({
  id: idSchema,
  /** Null for a type that the company made itself. */
  code: z.enum(['annual', 'sick', 'unpaid']).nullable(),
  name: z.string(),
  paid: z.boolean(),
  policy: leavePolicySchema,
});
export type LeaveTypeDetails = z.infer<typeof leaveTypeSchema>;

export const leaveBalanceSchema = z.object({
  type: leaveTypeSchema.omit({ policy: true }),
  /** Below zero when someone took more than they had. */
  minutes: z.number().int(),
  /**
   * Asked for and not decided yet. `minutes` is without it already. Left out for people who may
   * not know what is planned for this person, such as their manager.
   */
  pendingMinutes: z.number().int().optional(),
});
export type LeaveBalance = z.infer<typeof leaveBalanceSchema>;

/** Every type of the company, by name, also the ones that someone has nothing of. */
export interface LeaveBalances {
  items: LeaveBalance[];
}

export const adjustLeaveSchema = z.strictObject({
  typeId: idSchema,
  /** What to add, or with a minus what to take away. */
  minutes: z
    .number()
    .int()
    .min(-MAX_MINUTES)
    .max(MAX_MINUTES)
    .refine((minutes) => minutes !== 0, 'Enter an amount other than zero'),
  reason: z.string().trim().min(1, 'Say why').max(500, 'Use at most 500 characters'),
});
export type AdjustLeave = z.infer<typeof adjustLeaveSchema>;

const MAX_DAYS = 366;
const DAY_MS = 86_400_000;
const isRange = ({ from, to }: { from: string; to: string }) => from < to;
const isShort = ({ from, to }: { from: string; to: string }) =>
  Date.parse(to) - Date.parse(from) <= MAX_DAYS * DAY_MS;
const notARange = { path: ['to'], message: 'Choose a day after the first one' };
const tooLong = { path: ['to'], message: 'Choose at most a year' };

export const createLeaveRequestSchema = z
  .strictObject({
    typeId: idSchema,
    from: daySchema,
    /** The first day back. */
    to: daySchema,
    /** HR can read it, and so can whoever has to decide. Say so where people type it. */
    note: z.string().trim().max(500, 'Use at most 500 characters').default(''),
  })
  .refine(isRange, notARange)
  .refine(isShort, tooLong);
export type CreateLeaveRequest = z.infer<typeof createLeaveRequestSchema>;

/** What I asked for, and what everyone asked for whose leave I may see. */
export const leaveRequestQuerySchema = z.strictObject({
  ...pageQuerySchema.shape,
  cursor: idSchema.optional(),
  box: z.enum(['mine', 'team']),
});
export type LeaveRequestQuery = z.infer<typeof leaveRequestQuerySchema>;

const employeeSchema = z.object({ id: idSchema, name: z.string() });

export const leaveRequestSchema = z.object({
  id: idSchema,
  employee: employeeSchema,
  type: leaveBalanceSchema.shape.type,
  from: daySchema,
  /** The first day back. */
  to: daySchema,
  /**
   * The working time in it. Changes when a public holiday, someone's hours or their last day do,
   * so it is left out for people who may not know what is planned, such as their manager.
   */
  minutes: z.number().int().optional(),
  /** Only for the person, HR, and whoever has to decide while it waits for them. */
  note: z.string().optional(),
  status: z.enum(['pending', 'approved', 'rejected', 'cancelled']),
  requestedAt: z.iso.datetime(),
  /** Only the person who asked can, and only until approved leave starts. */
  canCancel: z.boolean(),
});
export type LeaveRequestDetails = z.infer<typeof leaveRequestSchema>;
export type LeaveRequestPage = Page<LeaveRequestDetails>;

/** The days in [from, to). */
export const absenceQuerySchema = z
  .strictObject({ from: daySchema, to: daySchema })
  .refine(isRange, notARange)
  .refine(isShort, tooLong);
export type AbsenceQuery = z.infer<typeof absenceQuerySchema>;

/** Approved leave of someone in my team, which can begin before the days I asked about. */
export const absenceSchema = z.object({
  employee: employeeSchema,
  from: daySchema,
  to: daySchema,
  /** Left out for people who may only know that someone is away. */
  type: leaveBalanceSchema.shape.type.optional(),
  /** Only for HR. */
  note: z.string().optional(),
});
export type Absence = z.infer<typeof absenceSchema>;
