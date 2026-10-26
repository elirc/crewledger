import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from './generated/client';

export * from './generated/client';
export * from './leave-types';
export * from './password';

/** What a service needs to run queries, whether or not it is inside a transaction. */
export type Db = Prisma.TransactionClient;

export function createPrismaClient(connectionString: string, options: { poolSize?: number } = {}) {
  // The adapter sends moments without an offset, so the session has to be in UTC.
  const adapter = new PrismaPg({
    connectionString,
    max: options.poolSize ?? 10,
    options: '-c TimeZone=UTC',
  });
  return new PrismaClient({ adapter });
}
