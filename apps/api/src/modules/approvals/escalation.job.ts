import { Injectable, Logger } from '@nestjs/common';
import { Clock } from '../../platform/clock';
import { Scheduled } from '../../platform/events';
import { PrismaService } from '../../platform/prisma.service';
import { StepsService } from './steps.service';

const EVERY_MS = 5 * 60_000;
const BATCH = 100;

@Injectable()
export class EscalationJob {
  private readonly logger = new Logger(EscalationJob.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly steps: StepsService,
  ) {}

  /**
   * Finds overdue steps of all companies at once, and then handles each with the ID of its own
   * company. Two runs at the same time are fine, because `move` looks again behind a lock.
   */
  @Scheduled('approvals.escalate', EVERY_MS)
  async run(): Promise<void> {
    const now = this.clock.now();
    let after: string | undefined;
    for (;;) {
      const due = await this.prisma.client.approvalStep.findMany({
        where: {
          status: 'waiting',
          dueAt: { lte: now },
          id: { gt: after },
          // Nobody can sign in to a suspended one, neither the assignee nor who comes next.
          request: { requester: { company: { status: 'active' } } },
        },
        orderBy: { id: 'asc' },
        take: BATCH,
        select: { id: true, companyId: true },
      });
      for (const { id, companyId } of due) {
        // One bad step must not hold up the rest. It is still due, so the next run tries again.
        await this.move(companyId, id, now).catch((error: unknown) =>
          this.logger.error({ stepId: id, err: error }, 'could not escalate a step'),
        );
      }
      if (due.length < BATCH) return;
      after = due.at(-1)!.id;
    }
  }

  private move(companyId: string, stepId: string, now: Date): Promise<void> {
    return this.prisma.transaction(async (tx) => {
      const step = await this.steps.lock(tx, companyId, stepId);
      // Someone decided, withdrew or moved it since we looked.
      if (step?.status !== 'waiting' || !step.dueAt || step.dueAt > now) return;
      await this.steps.escalate(tx, step, now);
    });
  }
}
