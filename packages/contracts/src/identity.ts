import { z } from 'zod';
import { idSchema, pageQuerySchema } from './common';

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email('Enter an email address'));

/** The upper limit only keeps someone from making the server hash a huge text. */
const passwordSchema = z.string().max(200);

export const signInSchema = z.strictObject({
  email: emailSchema,
  password: passwordSchema.min(1, 'Enter your password'),
});
export type SignIn = z.infer<typeof signInSchema>;

export const changePasswordSchema = z.strictObject({
  currentPassword: passwordSchema.min(1, 'Enter your password'),
  newPassword: passwordSchema.min(12, 'Use at least 12 characters'),
});
export type ChangePassword = z.infer<typeof changePasswordSchema>;

export const roleSchema = z.enum([
  'employee',
  'former_employee',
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

/** The roles a company admin can hand out. The others are derived or not theirs to give. */
export const assignableRoleSchema = roleSchema.extract([
  'hr_partner',
  'payroll_admin',
  'company_admin',
]);

export const companyUserSchema = z.object({
  id: idSchema,
  email: z.string(),
  displayName: z.string(),
  employeeId: idSchema.nullable(),
  disabled: z.boolean(),
  roles: z.array(assignableRoleSchema),
  /**
   * Where an HR partner is assigned. What is below these departments is included, not listed.
   * Some may be archived, and the department tree leaves those out. Send them back when you
   * change something else: once they are taken away, nobody can assign them again.
   */
  hrDepartmentIds: z.array(idSchema),
});
export type CompanyUser = z.infer<typeof companyUserSchema>;

export const userListQuerySchema = z.strictObject({
  ...pageQuerySchema.shape,
  cursor: idSchema.optional(),
  /** Part of a name or an email address. */
  search: z.string().trim().max(100).optional(),
});
export type UserListQuery = z.infer<typeof userListQuerySchema>;

const assignmentFields = {
  roles: z.array(assignableRoleSchema).transform((roles) => [...new Set(roles)]),
  hrDepartmentIds: z
    .array(idSchema.toLowerCase())
    .max(200)
    .default([])
    .transform((ids) => [...new Set(ids)]),
};

/** Replaces what someone has, so send every role they should keep. */
export const assignRolesSchema = z
  .strictObject({
    ...assignmentFields,
    /**
     * What the admin was looking at. If it is no longer true, the change is refused, because
     * saving an old page would bring back what a colleague has just taken away.
     */
    before: z.strictObject(assignmentFields),
  })
  .refine(
    ({ roles, hrDepartmentIds }) => roles.includes('hr_partner') === hrDepartmentIds.length > 0,
    {
      path: ['hrDepartmentIds'],
      message: 'An HR partner needs at least one department, and nobody else has any',
    },
  );
export type AssignRoles = z.infer<typeof assignRolesSchema>;
