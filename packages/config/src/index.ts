import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.url(),
  REDIS_URL: z.url(),
  API_PORT: z.coerce.number().int().default(4110),
  WEB_ORIGIN: z.url().default('http://localhost:5180'),
  SMTP_URL: z.url().default('smtp://127.0.0.1:1031'),
  DOCUMENT_DIR: z.string().default('./tmp/documents'),
  MAIL_FROM: z.email().default('no-reply@crewledger.example'),
  ACCOUNTING_WEBHOOK_SECRET: z.string().min(8),
  QUEUE_PREFIX: z
    .string()
    .regex(/^[\w-]+$/)
    .default('crewledger'),
  /** Lets anyone sign in as anyone. Off unless someone asks for it, and never in production. */
  SSO_MOCK: z.enum(['on', 'off']).default('off'),
  LOG_LEVEL: z.enum(['silent', 'debug', 'info', 'warn', 'error']).default('info'),
});

export type Env = z.infer<typeof schema>;

/** Reads the environment once at start-up and reports every problem together. */
export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const result = schema.safeParse(source);
  if (result.success) return result.data;
  const problems = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
  throw new Error(`Invalid environment. Compare it with .env.example.\n${problems.join('\n')}`);
}
