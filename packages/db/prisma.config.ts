import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'prisma/config';

const envFile = resolve(__dirname, '../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

export default defineConfig({
  schema: 'prisma/schema',
  migrations: { path: 'prisma/migrations' },
  // `prisma generate` runs in CI and in Docker without a database.
  datasource: { url: process.env.DATABASE_URL ?? 'postgresql://unset:unset@localhost:1/unset' },
});
