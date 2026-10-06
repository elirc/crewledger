import { z } from 'zod';

const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());

/** The upper limit only keeps someone from making the server hash a huge text. */
const passwordSchema = z.string().max(200);

export const signInSchema = z.strictObject({
  email: emailSchema,
  password: passwordSchema.min(1),
});
export type SignIn = z.infer<typeof signInSchema>;

export const changePasswordSchema = z.strictObject({
  currentPassword: passwordSchema.min(1),
  newPassword: passwordSchema.min(12, 'Use at least 12 characters'),
});
export type ChangePassword = z.infer<typeof changePasswordSchema>;

export const roleSchema = z.enum([
  'employee',
  'manager',
  'hr_partner',
  'payroll_admin',
  'company_admin',
  'system_admin',
]);

export const scopeSchema = z.enum(['self', 'line', 'dept', 'company', 'all']);

/** The signed-in person. Use `permissions` to decide what to show, the API checks again. */
export const meSchema = z.object({
  user: z.object({ id: z.uuid(), email: z.string(), displayName: z.string() }),
  /** Null for system administrators, who belong to no company. The same goes for `today`. */
  company: z
    .object({ id: z.uuid(), name: z.string(), currency: z.string(), timeZone: z.string() })
    .nullable(),
  /** Null for accounts without an employee record. */
  employeeId: z.uuid().nullable(),
  roles: z.array(roleSchema),
  /** The company's current day. */
  today: z.string().nullable(),
  /** Whose records each permission covers. A permission that is not listed is not held. */
  permissions: z.record(z.string(), z.array(scopeSchema)),
});
export type Me = z.infer<typeof meSchema>;

export const ssoStartSchema = z.strictObject({ email: emailSchema });
export type SsoStart = z.infer<typeof ssoStartSchema>;

const ssoStateSchema = z.string().regex(/^[\w-]{43}$/);

/** What we send along to the identity provider. The name of the hint is the one OpenID uses. */
export const ssoPromptSchema = z.strictObject({
  state: ssoStateSchema,
  login_hint: z.string().max(254).default(''),
});
export type SsoPrompt = z.infer<typeof ssoPromptSchema>;

export const ssoAnswerSchema = z.strictObject({ state: ssoStateSchema, email: emailSchema });
export type SsoAnswer = z.infer<typeof ssoAnswerSchema>;
