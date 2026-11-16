import type { NotificationKind, NotificationPage } from '@crewledger/contracts';
import { EventRegistry, Outbox, type DomainEvent } from '../../src/platform/events';
import type { TestApp } from '../app';
import type { Person } from '../approvals/fernhill';

export const url = '/api/app/notifications';

export async function read({ client }: Pick<Person, 'client'>, query = '') {
  const res = await client.get(`${url}${query}`).expect(200);
  return res.body as NotificationPage;
}

/** What someone can read in the app, newest first. */
export const titlesOf = async (person: Person) =>
  (await read(person)).items.map(({ title }) => title);

/** Everyone who was told something, by first name and in the order of the alphabet. */
export async function told(t: TestApp, kind?: NotificationKind): Promise<string[]> {
  const rows = await t.prisma.notification.findMany({
    where: { kind },
    select: { user: { select: { displayName: true } } },
  });
  return rows.map(({ user }) => user.displayName.split(' ')[0]!).sort();
}

/** Makes an event that no route makes yet, and lets the worker have it. */
export async function happens<T extends DomainEvent['type']>(
  t: TestApp,
  companyId: string,
  type: T,
  payload: DomainEvent<T>['payload'],
) {
  await t.app.get(Outbox).publish(t.prisma, companyId, type, payload);
  await t.flushOutbox();
}

/** Gives the newest event of a type to a consumer, whether or not it had it before. */
export async function deliver(t: TestApp, consumer: string, type: DomainEvent['type']) {
  const event = await t.prisma.outboxEvent.findFirstOrThrow({
    where: { type },
    orderBy: { id: 'desc' },
  });
  const handlers = t.app.get(EventRegistry).scan().consumers.get(consumer)!;
  await handlers.get(type)!(event as unknown as DomainEvent);
}

/** The first round makes notifications, and the second one sends the emails for them. */
export async function flushWithEmails(t: TestApp) {
  await t.flushOutbox();
  await t.flushOutbox();
}
