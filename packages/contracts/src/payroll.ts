import { z } from 'zod';
import { daySchema, idSchema, pageQuerySchema } from './common';

export const payFrequencySchema = z.enum(['monthly', 'fortnightly']);
export type PayFrequency = z.infer<typeof payFrequencySchema>;

const changeable = {
  name: z.string().trim().min(1, 'Enter a name').max(60, 'Use at most 60 characters'),
  /**
   * Days from the last day of a period to the day it is paid. 0 is the last day itself, and
   * below zero is before the period is over. On a weekend people are paid on the Friday before.
   */
  payDayOffset: z.number().int().min(-10).max(31),
};

export const createPayScheduleSchema = z
  .strictObject({
    ...changeable,
    /** Cannot be changed later, and neither can the first day. */
    frequency: payFrequencySchema,
    /** The first day of the first period. All later periods follow from it. */
    firstDay: daySchema,
  })
  .refine(({ frequency, firstDay }) => frequency !== 'monthly' || Number(firstDay.slice(8)) <= 28, {
    path: ['firstDay'],
    message: 'Choose a day up to the 28th, because every month has those',
  });
export type CreatePaySchedule = z.infer<typeof createPayScheduleSchema>;

/** A new pay day counts for the periods that have not started yet. */
export const updatePayScheduleSchema = z.strictObject(changeable);
export type UpdatePaySchedule = z.infer<typeof updatePayScheduleSchema>;

export const payScheduleSchema = z.object({
  id: idSchema,
  name: z.string(),
  frequency: payFrequencySchema,
  firstDay: z.string(),
  payDayOffset: z.number().int(),
});
export type PayScheduleDetails = z.infer<typeof payScheduleSchema>;

/** Finds the periods that have at least one day in [from, to). */
export const payPeriodQuerySchema = z
  .strictObject({ from: daySchema, to: daySchema })
  .refine(({ from, to }) => from < to, { path: ['to'], message: 'Choose a day after the start' });
export type PayPeriodQuery = z.infer<typeof payPeriodQuerySchema>;

export const payPeriodSchema = z.object({
  id: idSchema,
  startDate: z.string(),
  /** The first day of the next period. */
  endDate: z.string(),
  payDate: z.string(),
});
export type PayPeriodDetails = z.infer<typeof payPeriodSchema>;

/** Counts from the first day on. */
export const payScheduleChangeSchema = z.strictObject({
  /** Null for someone who is not paid through Crewledger. */
  scheduleId: idSchema.nullable(),
  effectiveFrom: daySchema,
  /** Needed when there is another change on a later day, because this one takes its place. */
  replacesLater: z.boolean().optional(),
});
export type PayScheduleChange = z.infer<typeof payScheduleChangeSchema>;

/** Goes on after the employment ends, but only days of the employment are paid. */
export const payScheduleEntrySchema = z.object({
  schedule: z.object({ id: idSchema, name: z.string() }),
  effectiveFrom: z.string(),
  /** The first day someone is not on it any more. */
  effectiveTo: z.string().nullable(),
});
export type PayScheduleEntry = z.infer<typeof payScheduleEntrySchema>;

export const payScheduleChangedSchema = z.object({
  /** Newest first. */
  items: z.array(payScheduleEntrySchema),
  /**
   * Periods of the new schedule that were paid while this person was on none. Show them, because
   * the person gets nothing for those days until someone makes a correction.
   */
  missedPeriods: z.array(payPeriodSchema),
});
export type PayScheduleChanged = z.infer<typeof payScheduleChangedSchema>;

export const levyCategorySchema = z.enum(['A', 'B', 'C']);
export type LevyCategory = z.infer<typeof levyCategorySchema>;

/**
 * In basis points. Null means the standard rate, whatever that is in the payroll scheme of the
 * day. The scheme also decides the highest one, so the API checks that.
 */
const pensionRateSchema = z.number().int().min(0).max(10_000).nullable();
/** Needed when the same field changes again on a later day, because this takes its place. */
const replacesLater = z.boolean().optional();

/** What people choose for themselves. It cannot start in a period that has been paid. */
export const pensionChoiceSchema = z.strictObject({
  pensionRateBps: pensionRateSchema,
  effectiveFrom: daySchema,
  replacesLater,
});
export type PensionChoice = z.infer<typeof pensionChoiceSchema>;

export const payDetailsChangeSchema = z
  .strictObject({
    /** Leave a field out to keep it, also where it is going to change on a later day. */
    levyCategory: levyCategorySchema.optional(),
    pensionRateBps: pensionRateSchema.optional(),
    effectiveFrom: daySchema,
    /** The first day the change does not apply to. Null means from then on. */
    effectiveTo: daySchema.nullable(),
    replacesLater,
  })
  .refine(
    (change) => change.levyCategory !== undefined || change.pensionRateBps !== undefined,
    'Send at least one of the two',
  )
  .refine(({ effectiveFrom, effectiveTo }) => effectiveTo === null || effectiveTo > effectiveFrom, {
    path: ['effectiveTo'],
    message: 'Choose a day after the first one',
  });
export type PayDetailsChange = z.infer<typeof payDetailsChangeSchema>;

const payDetailsSchema = z.object({
  levyCategory: levyCategorySchema,
  /** Null means the standard rate. */
  pensionRateBps: z.number().int().nullable(),
});

export const payDetailsOverviewSchema = z.object({
  /** What counts today. */
  current: payDetailsSchema,
  /**
   * Newest first, with what is planned. Days without an entry have category A and the standard
   * rate.
   */
  items: z.array(
    payDetailsSchema.extend({ effectiveFrom: z.string(), effectiveTo: z.string().nullable() }),
  ),
  standardPensionRateBps: z.number().int(),
  maxPensionRateBps: z.number().int(),
});
export type PayDetailsOverview = z.infer<typeof payDetailsOverviewSchema>;

/** How they follow each other is in docs/architecture.md. */
export const payrollRunStatusSchema = z.enum([
  'draft',
  'calculating',
  'calculation_failed',
  'preview',
  'approved',
  'finalising',
  'finalise_failed',
  'finalised',
  'cancelled',
]);
export type PayrollRunStatus = z.infer<typeof payrollRunStatusSchema>;

/** The period says which schedule it is for. */
export const createPayrollRunSchema = z.strictObject({ periodId: idSchema });
export type CreatePayrollRun = z.infer<typeof createPayrollRunSchema>;

export const payrollRunQuerySchema = z.strictObject({
  ...pageQuerySchema.shape,
  cursor: idSchema.optional(),
});
export type PayrollRunQuery = z.infer<typeof payrollRunQuerySchema>;

export const payrollRunSummarySchema = z.object({
  id: idSchema,
  /** What people call it, such as PR-00012. The journal in the bookkeeping has it too. */
  reference: z.string(),
  kind: z.enum(['regular', 'correction']),
  status: payrollRunStatusSchema,
  schedule: z.object({ id: idSchema, name: z.string() }),
  period: payPeriodSchema,
  createdBy: z.object({ id: idSchema, name: z.string() }),
  createdAt: z.string(),
  currency: z.string(),
  /** The sums of the payslips. Null as long as there is no preview. */
  totals: z
    .object({
      calculatedAt: z.string(),
      payslips: z.number().int(),
      grossMinor: z.number().int(),
      netMinor: z.number().int(),
      /** Gross plus employer costs. */
      costMinor: z.number().int(),
    })
    .nullable(),
});
export type PayrollRunSummary = z.infer<typeof payrollRunSummarySchema>;
