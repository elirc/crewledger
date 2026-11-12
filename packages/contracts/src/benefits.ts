import { z } from 'zod';
import { daySchema, idSchema, moneySchema } from './common';

export const benefitKindSchema = z.enum(['health', 'life', 'gym']);
export type BenefitKind = z.infer<typeof benefitKindSchema>;

const planFields = {
  /** Names the line on a payslip: HEALTH is taken as BENEFIT_HEALTH. */
  code: z
    .string()
    .regex(/^[A-Z][A-Z0-9_]{0,19}$/, 'Use up to 20 capital letters, digits and underscores'),
  name: z.string().trim().min(1, 'Enter a name').max(60, 'Use at most 60 characters'),
  kind: benefitKindSchema,
  /** Taken from pay before the income levy is worked out. Otherwise after it. */
  preTax: z.boolean(),
  /** How much of the premium the employer pays, in basis points. The employee pays the rest. */
  employerShareBps: z.number().int().min(0).max(10_000),
  activeFrom: daySchema,
  /**
   * The first day on which nobody is in it any more. Null while no end is planned. A plan that
   * ends on its first day was called off, and nobody is ever in it.
   */
  activeTo: daySchema.nullable(),
};

/**
 * Once someone has chosen the plan, only the name and the end can be different. The rest decides
 * what is taken from their pay, so new terms are a new plan that people choose again.
 */
export const saveBenefitPlanSchema = z
  .strictObject({
    ...planFields,
    /** For one person and one month, both shares together, in the currency of the company. */
    monthlyPremiumMinor: z.number().int().min(1, 'Enter an amount').max(100_000_00),
  })
  .refine(({ activeFrom, activeTo }) => activeTo === null || activeFrom <= activeTo, {
    path: ['activeTo'],
    message: 'Choose the first day or a later one',
  });
export type SaveBenefitPlan = z.infer<typeof saveBenefitPlanSchema>;

export const benefitPlanSchema = z.object({
  id: idSchema,
  ...planFields,
  monthlyPremium: moneySchema,
});
export type BenefitPlanDetails = z.infer<typeof benefitPlanSchema>;

const windowFields = {
  opensOn: daySchema,
  /** The first day on which it is closed. */
  closesOn: daySchema,
  /** The first day that the choices count for. */
  startsOn: daySchema,
};

/** Once a window has opened, only the closing day can be different. */
export const saveEnrolmentWindowSchema = z
  .strictObject(windowFields)
  .refine(({ opensOn, closesOn }) => opensOn < closesOn, {
    path: ['closesOn'],
    message: 'Choose a day after the opening day',
  })
  // Otherwise the last to choose would change days that are over, and may be paid.
  .refine(({ closesOn, startsOn }) => closesOn <= startsOn, {
    path: ['startsOn'],
    message: 'Choose the closing day or a later one',
  });
export type SaveEnrolmentWindow = z.infer<typeof saveEnrolmentWindowSchema>;

export const enrolmentWindowSchema = z.object({ id: idSchema, ...windowFields });
export type EnrolmentWindowDetails = z.infer<typeof enrolmentWindowSchema>;

/** For the person who is signed in. False leaves the plan. */
export const chooseBenefitSchema = z.strictObject({ planId: idSchema, enrolled: z.boolean() });
export type ChooseBenefit = z.infer<typeof chooseBenefitSchema>;

export const enrolmentSchema = z.object({
  plan: benefitPlanSchema.pick({ id: true, code: true, name: true, kind: true }),
  /** The first day in the plan, which can be one to come. */
  from: daySchema,
  /** The first day out of it: what they chose, the end of the plan, or the end of their job. */
  to: daySchema.nullable(),
});
export type EnrolmentDetails = z.infer<typeof enrolmentSchema>;

export const enrolmentListSchema = z.object({
  /** Oldest first. Two entries for the same plan never touch. */
  items: z.array(enrolmentSchema),
  /** Only for the person. Null while they cannot choose anything. */
  choosing: z
    .object({
      /** The first day that a choice made today counts for. */
      startsOn: daySchema,
      /** The first day on which they cannot choose any more. */
      closesOn: daySchema,
    })
    .nullable()
    .optional(),
});
export type EnrolmentList = z.infer<typeof enrolmentListSchema>;
