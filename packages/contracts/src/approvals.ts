import { z } from 'zod';
import { daySchema, idSchema, pageQuerySchema, type Page } from './common';

/** What can go through a chain. A new one also needs a default chain in the approvals module. */
export const approvalSubjectTypeSchema = z.enum([
  'compensation_change',
  'leave_request',
  'payroll_run',
  'timesheet',
]);
export type ApprovalSubjectType = z.infer<typeof approvalSubjectTypeSchema>;

export const approvalStepKindSchema = z.enum([
  'line_manager',
  'managers_manager',
  'hr_partner',
  'payroll_admin',
  'company_admin',
]);
export type ApprovalStepKind = z.infer<typeof approvalStepKindSchema>;

/**
 * What a condition can look at. The module that asks for approval supplies the number.
 * `increase_bps` is how much pay goes up. A cut is below zero, so it never meets a condition,
 * and a company that wants more eyes on cuts leaves the condition out.
 */
export const approvalFactSchema = z.enum(['increase_bps']);
export type ApprovalFacts = Partial<Record<z.infer<typeof approvalFactSchema>, number>>;

export const approvalPolicyStepSchema = z.strictObject({
  kind: approvalStepKindSchema,
  /** The step is only part of the chain when the fact is above this. Without it, always. */
  when: z
    .strictObject({ fact: approvalFactSchema, above: z.number().int().min(0).max(1_000_000) })
    .optional(),
  /** Working hours until an undecided step goes to someone above. Without it, it waits. */
  escalateAfterHours: z.number().int().min(1).max(400).optional(),
});
export type ApprovalPolicyStep = z.infer<typeof approvalPolicyStepSchema>;

export const saveApprovalPolicySchema = z.strictObject({
  /** An inactive policy is kept, and requests follow the default chain. */
  active: z.boolean(),
  steps: z
    .array(approvalPolicyStepSchema)
    .refine((steps) => new Set(steps.map((step) => step.kind)).size === steps.length, {
      message: 'Use each kind of step once',
    })
    // Otherwise a request that meets no condition would have nobody to approve it.
    .refine((steps) => steps.some((step) => !step.when), {
      message: 'At least one step has to apply to every request',
    }),
});
export type SaveApprovalPolicy = z.infer<typeof saveApprovalPolicySchema>;

export const approvalPolicySchema = z.object({
  subjectType: approvalSubjectTypeSchema,
  active: z.boolean(),
  steps: z.array(approvalPolicyStepSchema),
  /** What applies while the company has no active policy of its own. */
  defaultSteps: z.array(approvalPolicyStepSchema),
});
export type ApprovalPolicyDetails = z.infer<typeof approvalPolicySchema>;

export const decideApprovalSchema = z
  .strictObject({
    decision: z.enum(['approve', 'reject']),
    comment: z.string().trim().max(1000, 'Use at most 1000 characters').default(''),
  })
  .refine(({ decision, comment }) => decision === 'approve' || comment !== '', {
    path: ['comment'],
    message: 'Say why you reject it',
  });
export type DecideApproval = z.infer<typeof decideApprovalSchema>;

/** What waits for me, what I asked for, and what I decided. */
export const approvalBoxSchema = z.enum(['waiting', 'sent', 'done']);
export type ApprovalBox = z.infer<typeof approvalBoxSchema>;

export const approvalQuerySchema = z.strictObject({
  ...pageQuerySchema.shape,
  cursor: idSchema.optional(),
  box: approvalBoxSchema,
});
export type ApprovalQuery = z.infer<typeof approvalQuerySchema>;

const personSchema = z.object({ id: idSchema, name: z.string() });

export const approvalStepSchema = z.object({
  id: idSchema,
  kind: approvalStepKindSchema,
  status: z.enum(['upcoming', 'waiting', 'approved', 'rejected', 'skipped']),
  /** Null until it is the step's turn. */
  assignee: personSchema.nullable(),
  /** Who had it before, if it was not decided in time. */
  escalatedFrom: personSchema.nullable(),
  /** When it goes to someone above the assignee, if it does. */
  dueAt: z.iso.datetime().nullable(),
  decidedAt: z.iso.datetime().nullable(),
  /** The assignee, or the colleague who stood in for them. */
  decidedBy: personSchema.nullable(),
  /** Left out for an approver whose part is over, unless they wrote it. */
  comment: z.string().nullable().optional(),
});
export type ApprovalStepDetails = z.infer<typeof approvalStepSchema>;

export const approvalSchema = z.object({
  id: idSchema,
  subjectType: approvalSubjectTypeSchema,
  subjectId: idSchema,
  summary: z.string(),
  /** The page of the subject, which decides for itself what the reader may see. */
  link: z.string(),
  status: z.enum(['waiting', 'approved', 'rejected', 'cancelled']),
  requestedBy: personSchema,
  requestedAt: z.iso.datetime(),
  steps: z.array(approvalStepSchema),
  /** The step that waits for the reader or that they decided. Null for what they sent. */
  stepId: idSchema.nullable(),
  /** The assignee of that step, when it is not the reader. Show it as "for Hana Brook". */
  onBehalfOf: personSchema.nullable(),
});
export type Approval = z.infer<typeof approvalSchema>;
export type ApprovalPage = Page<Approval>;

export const createApprovalDelegationSchema = z
  .strictObject({
    /** The colleague who decides in your place. */
    employeeId: idSchema,
    from: daySchema,
    /** The first day it is over. */
    to: daySchema,
    /** Leave it out to hand over every kind of request. */
    subjectType: approvalSubjectTypeSchema.nullable().default(null),
  })
  .refine(({ from, to }) => from < to, {
    path: ['to'],
    message: 'Choose a day after the first one',
  });
export type CreateApprovalDelegation = z.infer<typeof createApprovalDelegationSchema>;

export const approvalDelegationSchema = z.object({
  id: idSchema,
  delegator: personSchema,
  delegate: personSchema,
  from: daySchema,
  to: daySchema,
  subjectType: approvalSubjectTypeSchema.nullable(),
});
export type ApprovalDelegationDetails = z.infer<typeof approvalDelegationSchema>;

export interface ApprovalDelegationList {
  items: ApprovalDelegationDetails[];
}
