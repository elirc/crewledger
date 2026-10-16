import { Injectable } from '@nestjs/common';
import type { AuditLogEntry, AuditQuery, Page } from '@crewledger/contracts';
import type { AuditEntry, Db, Prisma } from '@crewledger/db';
import { AccessService } from '../../platform/access.service';
import type { ApiKeyActor, SystemActor, UserActor } from '../../platform/actor';
import { DirectoryService } from '../../platform/directory.service';
import { PrismaService } from '../../platform/prisma.service';
import { AppError } from '../../platform/problem';

/** Enough of an actor to say who it was, for changes that are applied after the request. */
type Author =
  Pick<UserActor | SystemActor, 'type' | 'userId'> | Pick<ApiKeyActor, 'type' | 'keyId'>;

@Injectable()
export class AuditService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly directory: DirectoryService,
  ) {}

  /**
   * Call it in the transaction that makes the change, so that neither exists without the
   * other. `details` is read by company admins, who may see nobody's pay: write IDs and
   * names of fields, never an amount or an ID number.
   *
   * The company is the one that the change is about, whose admins will read the entry. It is
   * not taken from the actor, because a system administrator has none. Null means that the
   * change concerns the platform only.
   */
  async record(
    tx: Db,
    actor: Author,
    action: string,
    target: { type: string; id: string; companyId: string | null },
    details: Prisma.InputJsonObject = {},
  ): Promise<void> {
    await tx.auditEntry.create({
      data: {
        companyId: target.companyId,
        actorType: actor.type,
        actorId: actor.type === 'apiKey' ? actor.keyId : actor.userId,
        action,
        targetType: target.type,
        targetId: target.id,
        details,
      },
    });
  }

  /** What happened in the actor's company, newest first. */
  async list(actor: UserActor, query: AuditQuery): Promise<Page<AuditLogEntry>> {
    this.access.assertCompany(actor, 'audit.read');
    const { companyId } = actor;
    const { action, actorId, targetType, targetId, from, to, cursor, limit } = query;
    const createdAt = { gte: from && new Date(from), lt: to && new Date(to) };
    const conditions: Prisma.AuditEntryWhereInput[] = [
      { companyId, action, actorId, targetType, targetId, createdAt },
    ];
    if (cursor) conditions.push(await this.after(companyId, cursor));

    const db = this.prisma.client;
    const rows = await db.auditEntry.findMany({
      where: { AND: conditions },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const page = rows.slice(0, limit);
    // Only accounts of this company have a name here, so nobody learns who works for support.
    const actorIds = page.flatMap((row) => row.actorId ?? []);
    const accounts = await this.directory.accounts(db, companyId, actorIds);
    return {
      items: page.map((row) => describe(row, accounts.get(row.actorId ?? '')?.name ?? null)),
      nextCursor: rows.length > page.length ? page.at(-1)!.id : null,
    };
  }

  /** The entries after the last one of the previous page, so the ones that are older. */
  private async after(companyId: string, id: string): Promise<Prisma.AuditEntryWhereInput> {
    const last = await this.prisma.client.auditEntry.findFirst({
      where: { companyId, id },
      select: { id: true, createdAt: true },
    });
    if (!last) throw AppError.invalid('invalid_cursor', 'This page does not exist any more');
    const { createdAt } = last;
    return { OR: [{ createdAt: { lt: createdAt } }, { createdAt, id: { lt: last.id } }] };
  }
}

function describe(row: AuditEntry, actorName: string | null): AuditLogEntry {
  return {
    id: row.id,
    at: row.createdAt.toISOString(),
    action: row.action,
    actor: {
      type: row.actorType as AuditLogEntry['actor']['type'],
      id: row.actorId,
      name: actorName,
    },
    target: { type: row.targetType, id: row.targetId },
    details: row.details as AuditLogEntry['details'],
  };
}
