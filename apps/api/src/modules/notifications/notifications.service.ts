import { Injectable } from '@nestjs/common';
import type { NotificationKind, NotificationPage, NotificationQuery } from '@crewledger/contracts';
import type { Day } from '@crewledger/dates';
import type { UserActor } from '../../platform/actor';
import { Clock } from '../../platform/clock';
import { DirectoryService } from '../../platform/directory.service';
import { Outbox } from '../../platform/events';
import { PrismaService } from '../../platform/prisma.service';
import { AppError } from '../../platform/problem';
import { PreferencesService } from './preferences.service';

/** What happened, and where. */
export interface Occasion {
  /** The same each time the event is delivered. One person hears about one event once. */
  eventId: string;
  companyId: string;
  kind: NotificationKind;
  /** The current day of the company. */
  today: Day;
}

/** What one person gets to read. Say as little as possible, see docs/permissions.md. */
export interface Message {
  userId: string;
  title: string;
  link: string | null;
}

@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly directory: DirectoryService,
    private readonly outbox: Outbox,
    private readonly preferences: PreferencesService,
  ) {}

  /**
   * Tells people, each in the way they chose. It does not know who may hear what. The caller has to
   * decide that. All it checks is that they can still sign in, so that someone who has left hears
   * nothing more.
   *
   * An email is an event of its own, with its own queue. So it is tried again without making the
   * notification again, and a mail server that is down does not hold up the app.
   */
  async tell({ eventId, companyId, kind, today }: Occasion, messages: Message[]): Promise<void> {
    const userIds = messages.map(({ userId }) => userId);
    await this.prisma.transaction(async (tx) => {
      const addresses = await this.directory.addressesOf(tx, companyId, userIds, today);
      const choices = await this.preferences.choicesOf(tx, companyId, userIds, kind);
      const data = messages.flatMap((message) => {
        const { inApp, byEmail } = choices.get(message.userId)!;
        if (!addresses.has(message.userId) || !(inApp || byEmail)) return [];
        return [{ companyId, eventId, kind, inApp, byEmail, ...message }];
      });
      if (data.length === 0) return;
      const created = await tx.notification.createManyAndReturn({
        data,
        skipDuplicates: true,
        select: { id: true, byEmail: true },
      });
      for (const { id: notificationId, byEmail } of created) {
        if (!byEmail) continue;
        await this.outbox.publish(tx, companyId, 'notification.created', { notificationId });
      }
    });
  }

  /** The person's own, with the newest first. */
  async list(actor: UserActor, { cursor, limit }: NotificationQuery): Promise<NotificationPage> {
    if (hasLeft(actor)) return { items: [], nextCursor: null, unread: 0 };
    const mine = inAppOf(actor);
    const [rows, unread] = await Promise.all([
      this.prisma.client.notification.findMany({
        where: { ...mine, id: { lt: cursor } },
        orderBy: { id: 'desc' },
        take: limit + 1,
      }),
      this.prisma.client.notification.count({ where: { ...mine, readAt: null } }),
    ]);
    const page = rows.slice(0, limit);
    return {
      items: page.map(({ id, kind, title, link, createdAt, readAt }) => ({
        id,
        kind,
        title,
        link,
        createdAt: createdAt.toISOString(),
        readAt: readAt === null ? null : readAt.toISOString(),
      })),
      nextCursor: rows.length > limit ? page.at(-1)!.id : null,
      unread,
    };
  }

  /** Doing it twice is fine, and keeps the first moment. */
  async read(actor: UserActor, id: string): Promise<void> {
    if (hasLeft(actor)) throw notFound();
    const mine = { ...inAppOf(actor), id };
    const { count } = await this.prisma.client.notification.updateMany({
      where: { ...mine, readAt: null },
      data: { readAt: this.clock.now() },
    });
    if (count > 0) return;
    const known = await this.prisma.client.notification.count({ where: mine });
    if (known === 0) throw notFound();
  }

  /** The IDs go up with the time, so this is everything up to that one. */
  async readAll(actor: UserActor, upTo: string): Promise<void> {
    if (hasLeft(actor)) return;
    await this.prisma.client.notification.updateMany({
      where: { ...inAppOf(actor), id: { lte: upTo }, readAt: null },
      data: { readAt: this.clock.now() },
    });
  }
}

const inAppOf = ({ companyId, userId }: UserActor) => ({ companyId, userId, inApp: true });

/** Most of them are about other people, and someone who has left has no business with those. */
const hasLeft = ({ roles }: UserActor) => roles.includes('former_employee');

const notFound = () => AppError.notFound('The notification');
