import 'reflect-metadata';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { User } from '@crewledger/db';
import { factories, openTestDatabase } from '@crewledger/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { EventRegistry, type DomainEvent } from '../src/platform/events';
import { configureHttp } from '../src/platform/http';

/** Starts the real application against this Jest worker's own database. */
export async function startApp(
  options: { controllers?: (new (...args: never[]) => unknown)[] } = {},
) {
  const db = await openTestDatabase();
  const builder = Test.createTestingModule({
    imports: [AppModule],
    controllers: options.controllers ?? [],
  });
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({
    rawBody: true,
    logger: false,
  });
  configureHttp(app);
  await app.init();

  const make = factories(db.prisma);
  return {
    app,
    prisma: db.prisma,
    make,
    reset: db.reset,
    /** A guest. */
    http: () => request(app.getHttpServer()),
    /** A signed-in client: `const hr = await t.as(user); await hr.get('/api/app/...')` */
    as: async (user: User) =>
      request.agent(app.getHttpServer()).set('cookie', await make.cookieFor(user)),
    /** Delivers waiting domain events to their consumers now, without Redis. */
    flushOutbox: async () => {
      const { consumers } = app.get(EventRegistry).scan();
      const events = await db.prisma.outboxEvent.findMany({
        where: { publishedAt: null },
        orderBy: { id: 'asc' },
      });
      for (const event of events) {
        for (const handlers of consumers.values()) {
          await handlers.get(event.type as DomainEvent['type'])?.(event as unknown as DomainEvent);
        }
        await db.prisma.outboxEvent.update({
          where: { id: event.id },
          data: { publishedAt: new Date() },
        });
      }
      return events.length;
    },
    stop: async () => {
      await app.close();
      await db.close();
    },
  };
}

export type TestApp = Awaited<ReturnType<typeof startApp>>;
