import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { createPrismaClient, type Db, type PrismaClient } from '@crewledger/db';
import { ENV, type Env } from './env';

/**
 * Services take a `Db` argument when they can take part in a caller's transaction:
 *
 *   await this.prisma.transaction((tx) => this.people.hire(tx, input));
 */
@Injectable()
export class PrismaService implements OnApplicationShutdown {
  readonly client: PrismaClient;

  constructor(@Inject(ENV) env: Env) {
    this.client = createPrismaClient(env.DATABASE_URL);
  }

  transaction<T>(work: (tx: Db) => Promise<T>): Promise<T> {
    return this.client.$transaction(work, { timeout: 10_000, maxWait: 5_000 });
  }

  async onApplicationShutdown() {
    await this.client.$disconnect();
  }
}
