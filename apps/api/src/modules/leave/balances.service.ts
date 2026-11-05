import { Injectable } from '@nestjs/common';
import type { AdjustLeave, LeaveBalances } from '@crewledger/contracts';
import type { Db, LeaveEntry } from '@crewledger/db';
import { AccessService } from '../../platform/access.service';
import type { UserActor } from '../../platform/actor';
import { Clock } from '../../platform/clock';
import { PrismaService } from '../../platform/prisma.service';
import { AppError } from '../../platform/problem';
import { AuditService } from '../audit';
import { typeFields } from './leave-types.service';

export interface AccountKey {
  companyId: string;
  employeeId: string;
  typeId: string;
}

type NewEntry = Pick<LeaveEntry, 'kind' | 'minutes'> &
  Partial<Pick<LeaveEntry, 'requestId' | 'reason' | 'createdBy'>>;

@Injectable()
export class BalancesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly clock: Clock,
    private readonly audit: AuditService,
  ) {}

  async list(actor: UserActor, employeeId: string): Promise<LeaveBalances> {
    await this.access.assert(actor, 'leave.read', employeeId);
    const { companyId } = actor;
    const db = this.prisma.client;
    const [types, accounts] = await Promise.all([
      db.leaveType.findMany({
        where: { companyId },
        orderBy: { name: 'asc' },
        select: typeFields,
      }),
      db.leaveAccount.findMany({
        where: { companyId, employeeId },
        select: { id: true, typeId: true },
      }),
    ]);
    const sums = await db.leaveEntry.groupBy({
      by: ['accountId'],
      where: { companyId, accountId: { in: accounts.map(({ id }) => id) } },
      _sum: { minutes: true },
    });
    // Changes with a last day that is only planned, see RequestsService.describe.
    const mayKnowPlans = await this.access.can(actor, 'employee.read_private', employeeId);
    const waiting = await db.leaveRequest.groupBy({
      by: ['typeId'],
      where: { companyId, employeeId, status: 'pending' },
      _sum: { minutes: true },
    });
    const pending = new Map(waiting.map((row) => [row.typeId, row._sum.minutes ?? 0]));
    const byAccount = new Map(sums.map((row) => [row.accountId, row._sum.minutes ?? 0]));
    const byType = new Map(accounts.map(({ id, typeId }) => [typeId, byAccount.get(id) ?? 0]));
    return {
      items: types.map((type) => ({
        type,
        minutes: byType.get(type.id) ?? 0,
        ...(mayKnowPlans && { pendingMinutes: pending.get(type.id) ?? 0 }),
      })),
    };
  }

  /**
   * Below zero is allowed whatever the policy says, because HR uses this to put things right.
   *
   * The ledger keeps the amount, the reason and who it was. A company admin reads the audit log
   * and may not see anyone's leave, so the entry there only points at the ledger.
   */
  async adjust(actor: UserActor, employeeId: string, input: AdjustLeave): Promise<LeaveBalances> {
    await this.access.assert(actor, 'leave.adjust', employeeId);
    const { companyId, userId } = actor;
    const { typeId, minutes, reason } = input;
    await this.prisma.transaction(async (tx) => {
      const known = await tx.leaveType.count({ where: { companyId, id: typeId } });
      if (known === 0) throw AppError.notFound('The leave type');
      const whose = { companyId, employeeId, typeId };
      const entry = { kind: 'adjustment', minutes, reason, createdBy: userId } as const;
      const entryId = await this.enter(tx, whose, entry);
      const target = { type: 'employee', id: employeeId, companyId };
      await this.audit.record(tx, actor, 'leave.adjusted', target, { entryId });
    });
    return this.list(actor, employeeId);
  }

  /** What someone has of a type, without what they asked for already. */
  async of(db: Db, { companyId, employeeId, typeId }: AccountKey): Promise<number> {
    const { _sum } = await db.leaveEntry.aggregate({
      where: { companyId, account: { employeeId, typeId } },
      _sum: { minutes: true },
    });
    return _sum.minutes ?? 0;
  }

  /** Writes to the ledger, and opens the account if it is the first time. Returns the ID. */
  async enter(tx: Db, key: AccountKey, entry: NewEntry): Promise<string> {
    const { id } = await tx.leaveEntry.create({
      data: {
        ...entry,
        companyId: key.companyId,
        accountId: await this.open(tx, key),
        createdAt: this.clock.now(),
      },
      select: { id: true },
    });
    return id;
  }

  /** Returns the ID of the account, which may be new. */
  private async open(tx: Db, key: AccountKey): Promise<string> {
    await tx.leaveAccount.createMany({ data: [key], skipDuplicates: true });
    const { id } = await tx.leaveAccount.findUniqueOrThrow({
      where: { companyId_employeeId_typeId: key },
      select: { id: true },
    });
    return id;
  }
}
