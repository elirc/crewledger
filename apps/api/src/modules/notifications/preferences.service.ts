import { Injectable } from '@nestjs/common';
import {
  notificationKindSchema,
  type NotificationKind,
  type NotificationPreferenceDetails,
  type SaveNotificationPreference,
} from '@crewledger/contracts';
import type { Db } from '@crewledger/db';
import type { UserActor } from '../../platform/actor';
import { PrismaService } from '../../platform/prisma.service';
import { AppError } from '../../platform/problem';

/** For everyone who has not chosen yet. */
const BOTH: SaveNotificationPreference = { inApp: true, byEmail: true };

/**
 * What nobody can switch off, because it is there so that someone notices. Payroll admins hear who
 * else gets to see pay. And whoever changes a bank account to steal a salary may have got into the
 * session of that person, and would switch this off first. The database has the same rules.
 */
const ALWAYS: Partial<Record<NotificationKind, SaveNotificationPreference>> = {
  role_granted: { inApp: true, byEmail: false },
  bank_account_changed: { inApp: true, byEmail: true },
};
const alwaysOf = (kind: NotificationKind) => ALWAYS[kind] ?? { inApp: false, byEmail: false };

/** How people want to be told. These are their own, so there is no permission to ask for. */
@Injectable()
export class PreferencesService {
  constructor(private readonly prisma: PrismaService) {}

  async list({ companyId, userId }: UserActor): Promise<NotificationPreferenceDetails[]> {
    const rows = await this.prisma.client.notificationPreference.findMany({
      where: { companyId, userId },
    });
    const chosen = new Map(rows.map((row) => [row.kind, row]));
    return notificationKindSchema.options.map((kind) => describe(kind, chosen.get(kind) ?? BOTH));
  }

  async save(
    { companyId, userId }: UserActor,
    kind: NotificationKind,
    { inApp, byEmail }: SaveNotificationPreference,
  ): Promise<NotificationPreferenceDetails> {
    const always = alwaysOf(kind);
    const errors = [
      ...(always.inApp && !inApp
        ? [{ path: 'inApp', message: 'You always hear about this in the app' }]
        : []),
      ...(always.byEmail && !byEmail
        ? [{ path: 'byEmail', message: 'You always get an email about this' }]
        : []),
    ];
    if (errors.length > 0) {
      throw AppError.invalid('always_on', 'Nobody can switch this off', errors);
    }
    const row = await this.prisma.client.notificationPreference.upsert({
      where: { userId_kind: { userId, kind } },
      create: { companyId, userId, kind, inApp, byEmail },
      update: { inApp, byEmail },
    });
    return describe(kind, row);
  }

  /** What each of these people wants for one kind. Everyone is in the answer. */
  async choicesOf(
    db: Db,
    companyId: string,
    userIds: string[],
    kind: NotificationKind,
  ): Promise<Map<string, SaveNotificationPreference>> {
    const rows = await db.notificationPreference.findMany({
      where: { companyId, userId: { in: userIds }, kind },
      select: { userId: true, inApp: true, byEmail: true },
    });
    const chosen = new Map(rows.map(({ userId, ...choice }) => [userId, choice]));
    return new Map(userIds.map((userId) => [userId, chosen.get(userId) ?? BOTH]));
  }
}

const describe = (
  kind: NotificationKind,
  { inApp, byEmail }: SaveNotificationPreference,
): NotificationPreferenceDetails => ({
  kind,
  inApp,
  byEmail,
  alwaysInApp: alwaysOf(kind).inApp,
  alwaysByEmail: alwaysOf(kind).byEmail,
});
