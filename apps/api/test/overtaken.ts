import type { Db, PrismaClient } from '@crewledger/db';
import type { Response } from 'supertest';

/**
 * Sends a request that starts before a change and has to wait for it. The server must be
 * listening (`t.app.listen(0)`), and the change must lock something that the request needs.
 */
export async function overtakenBy(
  prisma: PrismaClient,
  change: (tx: Db) => Promise<unknown>,
  send: () => PromiseLike<Response>,
): Promise<Response> {
  let answer: Promise<Response> | undefined;
  await prisma.$transaction(
    async (tx) => {
      await change(tx);
      answer = Promise.resolve(send());
      await someoneWaitsForALock(prisma);
    },
    { timeout: 20_000 },
  );
  return answer!;
}

async function someoneWaitsForALock(prisma: PrismaClient) {
  for (let tries = 0; tries < 200; tries += 1) {
    const [row] = await prisma.$queryRaw<{ waiting: number }[]>`
      SELECT count(*)::int AS waiting FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'`;
    if (row!.waiting > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('nobody waited for a lock');
}
