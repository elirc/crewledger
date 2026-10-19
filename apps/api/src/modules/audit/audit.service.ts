import { Injectable } from '@nestjs/common';
import type { Db, Prisma } from '@crewledger/db';
import type { ApiKeyActor, SystemActor, UserActor } from '../../platform/actor';

/** Enough of an actor to say who it was, for changes that are applied after the request. */
type Author =
  Pick<UserActor | SystemActor, 'type' | 'userId'> | Pick<ApiKeyActor, 'type' | 'keyId'>;

@Injectable()
export class AuditService {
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
}
