import { createPrismaClient, type PrismaClient } from '@crewledger/db';
import { Client } from 'pg';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { adminUrl, prefix } = require('../names') as { adminUrl: string; prefix: string };

export interface TestDatabase {
  prisma: PrismaClient;
  /** Empties every table. Call it before each test, not after, so a failure can be inspected. */
  reset(): Promise<void>;
  close(): Promise<void>;
}

/** Connects to this Jest worker's own database, creating it from the template if needed. */
export async function openTestDatabase(): Promise<TestDatabase> {
  const name = `${prefix}_${process.env.JEST_WORKER_ID ?? '1'}`;
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  const existing = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
  if (existing.rowCount === 0) {
    // Only one session at a time may copy a template.
    await admin.query('SELECT pg_advisory_lock(727275)');
    await admin.query(`CREATE DATABASE "${name}" TEMPLATE "${prefix}_template"`);
  }
  await admin.end();

  const prisma = createPrismaClient(process.env.DATABASE_URL!, { poolSize: 20 });
  const tables = await prisma.$queryRaw<{ name: string }[]>`
    SELECT quote_ident(tablename) AS name FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  const list = tables.map((t) => t.name).join(', ');

  return {
    prisma,
    reset: async () => {
      if (list) await prisma.$executeRawUnsafe(`TRUNCATE ${list} CASCADE`);
    },
    close: () => prisma.$disconnect(),
  };
}

export * from './factories';
