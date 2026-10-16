import { z } from 'zod';
import { idSchema, pageQuerySchema } from './common';

/** With a time zone. The text is compared so that a year PostgreSQL cannot store stops here. */
const momentSchema = z.iso
  .datetime({ offset: true, error: 'Enter a moment such as 2026-10-14T00:00:00Z' })
  .refine((moment) => moment >= '1900' && moment < '9999', 'Choose a moment from 1900 on');

/** Every filter that is left out matches everything. */
export const auditQuerySchema = z
  .strictObject({
    ...pageQuerySchema.shape,
    cursor: idSchema.optional(),
    /** The whole name, such as `company.updated`. */
    action: z.string().min(1).max(100).optional(),
    /** Who did it. A user, or an API key. */
    actorId: idSchema.optional(),
    /** The kind of thing that changed, such as `employee`. */
    targetType: z.string().min(1).max(100).optional(),
    targetId: idSchema.optional(),
    /**
     * Moments and not days, because an entry has a time. To show one day, send midnight in the
     * time zone that the page shows the entries in. `from` is included and `to` is not.
     */
    from: momentSchema.optional(),
    to: momentSchema.optional(),
  })
  .refine(({ from, to }) => !from || !to || new Date(from) < new Date(to), {
    path: ['to'],
    message: 'Choose a moment after the start',
  });
export type AuditQuery = z.infer<typeof auditQuerySchema>;

export const auditLogEntrySchema = z.object({
  id: idSchema,
  at: z.iso.datetime(),
  /** For example `company.updated` or `document.uploaded`. New ones can appear at any time. */
  action: z.string(),
  actor: z.object({
    type: z.enum(['user', 'system', 'apiKey']),
    id: idSchema.nullable(),
    /** Null for someone who has no account in the company, such as platform support. */
    name: z.string().nullable(),
  }),
  target: z.object({ type: z.string(), id: idSchema }),
  /** IDs and names of fields. What is in it depends on the action. */
  details: z.record(z.string(), z.unknown()),
});
export type AuditLogEntry = z.infer<typeof auditLogEntrySchema>;
