import { z } from 'zod';
import { idSchema } from './common';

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
