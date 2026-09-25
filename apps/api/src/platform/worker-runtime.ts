import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { Queue, Worker, type ConnectionOptions } from 'bullmq';
import { Clock } from './clock';
import { ENV, type Env } from './env';
import { EventRegistry, type DomainEvent } from './events';
import { PrismaService } from './prisma.service';

const POLL_MS = 500;
const BATCH = 100;

/** Moves events from the outbox to BullMQ and runs the consumers. Worker process only. */
@Injectable()
export class WorkerRuntime implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(WorkerRuntime.name);
  private readonly connection: ConnectionOptions;
  private readonly queues = new Map<string, Queue>();
  private readonly workers: Worker[] = [];
  private timer?: NodeJS.Timeout;
  private relaying: Promise<unknown> = Promise.resolve();
  private stopping = false;

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly prisma: PrismaService,
    private readonly registry: EventRegistry,
    private readonly clock: Clock,
  ) {
    this.connection = { url: env.REDIS_URL, maxRetriesPerRequest: null };
  }

  async onApplicationBootstrap() {
    this.registry.scan();
    for (const [name, handlers] of this.registry.consumers) {
      this.queues.set(name, this.queue(name));
      this.work(name, async (job) => {
        const event = job.data as DomainEvent;
        const handler = handlers.get(event.type);
        // Completing it would lose the event. A newer worker may know what to do with it.
        if (!handler) throw new Error(`${name} has no handler for ${event.type}`);
        await handler(event);
      });
    }
    if (this.registry.scheduled.size > 0) {
      const queue = this.queue('scheduled');
      this.queues.set('scheduled', queue);
      for (const [name, job] of this.registry.scheduled) {
        await queue.upsertJobScheduler(name, { every: job.everyMs }, { name });
      }
      this.work('scheduled', (job) => this.registry.scheduled.get(job.name)?.run());
    }
    this.poll();
    this.logger.log(
      `worker ready: ${this.registry.consumers.size} consumers, ${this.registry.scheduled.size} scheduled jobs`,
    );
  }

  async onApplicationShutdown() {
    this.stopping = true;
    clearTimeout(this.timer);
    await this.relaying;
    await Promise.all(this.workers.map((worker) => worker.close()));
    await Promise.all([...this.queues.values()].map((queue) => queue.close()));
  }

  /**
   * Publishes one batch and returns how many events it moved. Rows stay locked while they
   * are handed to Redis. If we crash after that and before the commit, the events are sent
   * again under the same job ID, which is what "at least once" means.
   */
  relayOnce(): Promise<number> {
    return this.prisma.transaction(async (tx) => {
      const rows = await tx.$queryRaw<DomainEvent[]>`
        SELECT id, type, company_id AS "companyId", payload FROM outbox_events
        WHERE published_at IS NULL
        ORDER BY id
        LIMIT ${BATCH}
        FOR UPDATE SKIP LOCKED`;
      if (rows.length === 0) return 0;
      const known = new Set(
        [...this.registry.consumers.values()].flatMap((handlers) => [...handlers.keys()]),
      );
      const unknown = new Set(rows.map((row) => row.type).filter((type) => !known.has(type)));
      if (unknown.size > 0) this.logger.warn(`no consumer for ${[...unknown].join(', ')}`);
      for (const [name, handlers] of this.registry.consumers) {
        const jobs = rows
          .filter((row) => handlers.has(row.type))
          .map((row) => ({ name: row.type, data: row, opts: { jobId: row.id } }));
        if (jobs.length > 0) await this.queues.get(name)!.addBulk(jobs);
      }
      await tx.outboxEvent.updateMany({
        where: { id: { in: rows.map((row) => row.id) } },
        data: { publishedAt: this.clock.now() },
      });
      return rows.length;
    });
  }

  private poll() {
    this.relaying = this.relayOnce()
      .catch((error: unknown) => {
        this.logger.error(error, 'outbox relay failed');
        return 0;
      })
      .then((moved) => {
        // A full batch means there is probably more waiting.
        if (!this.stopping)
          this.timer = setTimeout(() => this.poll(), moved === BATCH ? 0 : POLL_MS);
      });
  }

  private queue(name: string) {
    return new Queue(name, {
      connection: this.connection,
      prefix: this.env.QUEUE_PREFIX,
      defaultJobOptions: {
        attempts: 5,
        backoff: { type: 'exponential', delay: 1_000 },
        removeOnComplete: { age: 24 * 3600, count: 5_000 },
      },
    });
  }

  private work(
    name: string,
    run: (job: { name: string; data: unknown }) => Promise<void> | undefined,
  ) {
    const worker = new Worker(name, async (job) => run(job), {
      connection: this.connection,
      prefix: this.env.QUEUE_PREFIX,
      concurrency: 5,
    });
    worker.on('failed', (job, error) =>
      this.logger.error({ queue: name, job: job?.id, attempt: job?.attemptsMade, err: error }),
    );
    worker.on('error', (error) => this.logger.error(error));
    this.workers.push(worker);
  }
}
