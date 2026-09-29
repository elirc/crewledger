import { z } from 'zod';

const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());

/** The upper limit only keeps someone from making the server hash a huge text. */
const passwordSchema = z.string().max(200);

export const signInSchema = z.strictObject({
  email: emailSchema,
  password: passwordSchema.min(1),
});
export type SignIn = z.infer<typeof signInSchema>;
