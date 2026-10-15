import { z } from 'zod';

export const moneySchema = z.object({
  amountMinor: z.number().int(),
  currency: z.string().length(3),
});

/** The body of every error response, as application/problem+json. */
export const problemSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  code: z.string(),
  detail: z.string().optional(),
  requestId: z.string().optional(),
  errors: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
});
export type Problem = z.infer<typeof problemSchema>;

/**
 * In small letters, the way PostgreSQL writes them. Capitals are valid in a UUID, and code that
 * compares two IDs would take the same one for another.
 */
export const idSchema = z.uuid().toLowerCase();

/** A calendar day, see ADR 3. PostgreSQL has no year zero, so a typo stops here. */
export const daySchema = z.iso
  .date('Enter a day as YYYY-MM-DD')
  .refine((day) => day >= '1900-01-01', 'Choose a day from 1900 on');

export const pageQuerySchema = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(24),
});
export type PageQuery = z.infer<typeof pageQuerySchema>;

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export const healthSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  checks: z.record(z.string(), z.enum(['up', 'down'])),
});
export type Health = z.infer<typeof healthSchema>;
