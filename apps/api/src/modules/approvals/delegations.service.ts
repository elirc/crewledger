import { Injectable } from '@nestjs/common';
import type {
  ApprovalDelegationDetails,
  ApprovalSubjectType,
  CreateApprovalDelegation,
} from '@crewledger/contracts';
import { toDate, toDay, type Day } from '@crewledger/dates';
import type { ApprovalDelegation, Db } from '@crewledger/db';
import type { UserActor } from '../../platform/actor';
import { Clock } from '../../platform/clock';
import { DirectoryService } from '../../platform/directory.service';
import { PrismaService } from '../../platform/prisma.service';
import { AppError } from '../../platform/problem';
import { AuditService } from '../audit';

/** Someone who lets the reader decide in their place. */
export interface Delegator {
  userId: string;
  /** Null for every kind of request. */
  subjectType: string | null;
}

@Injectable()
export class DelegationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly directory: DirectoryService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Whose steps someone may decide today, besides their own. It does not pass on: what Hana
   * gave to Dele does not go to the person Dele chose. And someone who has left has nothing
   * left to give.
   */
  async delegatorsOf(
    db: Db,
    companyId: string,
    delegateId: string,
    today: Day,
  ): Promise<Delegator[]> {
    const rows = await db.approvalDelegation.findMany({
      where: {
        companyId,
        delegateId,
        revokedAt: null,
        effectiveFrom: { lte: toDate(today) },
        effectiveTo: { gt: toDate(today) },
      },
      select: { delegatorId: true, subjectType: true },
    });
    const ids = rows.map((row) => row.delegatorId);
    const usable = await this.directory.usableAmong(db, companyId, ids, today);
    return rows
      .filter((row) => usable.has(row.delegatorId))
      .map(({ delegatorId, subjectType }) => ({ userId: delegatorId, subjectType }));
  }

  /** The other way round: who may decide in the place of someone today. */
  async delegatesOf(
    db: Db,
    companyId: string,
    delegatorId: string,
    subjectType: string,
    today: Day,
  ): Promise<string[]> {
    const rows = await db.approvalDelegation.findMany({
      where: {
        companyId,
        delegatorId,
        revokedAt: null,
        effectiveFrom: { lte: toDate(today) },
        effectiveTo: { gt: toDate(today) },
        OR: [{ subjectType: null }, { subjectType }],
      },
      select: { delegateId: true },
    });
    return rows.map(({ delegateId }) => delegateId);
  }

  /** What the reader gave and received, as long as it is not over. */
  async list({ companyId, userId, today }: UserActor): Promise<ApprovalDelegationDetails[]> {
    const rows = await this.prisma.client.approvalDelegation.findMany({
      where: {
        companyId,
        OR: [{ delegatorId: userId }, { delegateId: userId }],
        revokedAt: null,
        effectiveTo: { gt: toDate(today) },
      },
      orderBy: [{ effectiveFrom: 'asc' }, { id: 'asc' }],
    });
    return this.describe(this.prisma.client, companyId, rows);
  }

  /** People hand over their own steps only, so there is no permission to ask for. */
  async create(
    actor: UserActor,
    { employeeId, from, to, subjectType }: CreateApprovalDelegation,
  ): Promise<ApprovalDelegationDetails> {
    const { companyId, userId, today } = actor;
    if (from < today) {
      throw refused('delegation_in_past', 'from', 'Choose today or a later day');
    }
    return this.prisma.transaction(async (tx) => {
      if (!(await this.directory.isUsable(tx, companyId, userId, today))) {
        throw AppError.forbidden();
      }
      const delegate = await this.directory.accountOf(tx, companyId, employeeId, today);
      if (!delegate) throw AppError.notFound('An account for this colleague');
      if (delegate.userId === userId) {
        throw refused('delegate_is_you', 'employeeId', 'Choose someone else than yourself');
      }
      const row = await tx.approvalDelegation.create({
        data: {
          companyId,
          delegatorId: userId,
          delegateId: delegate.userId,
          effectiveFrom: toDate(from),
          effectiveTo: toDate(to),
          subjectType,
        },
      });
      await this.record(tx, actor, 'created', row);
      return (await this.describe(tx, companyId, [row]))[0]!;
    });
  }

  /** Ends it now. Only the person who gave it can, and doing it twice is fine. */
  async revoke(actor: UserActor, id: string): Promise<void> {
    const { companyId, userId } = actor;
    await this.prisma.transaction(async (tx) => {
      const [revoked] = await tx.approvalDelegation.updateManyAndReturn({
        where: { companyId, id, delegatorId: userId, revokedAt: null },
        data: { revokedAt: this.clock.now() },
      });
      if (revoked) return this.record(tx, actor, 'revoked', revoked);
      const known = await tx.approvalDelegation.count({
        where: { companyId, id, delegatorId: userId },
      });
      if (known === 0) throw AppError.notFound('The delegation');
    });
  }

  private async describe(
    db: Db,
    companyId: string,
    rows: ApprovalDelegation[],
  ): Promise<ApprovalDelegationDetails[]> {
    const ids = rows.flatMap((row) => [row.delegatorId, row.delegateId]);
    const accounts = await this.directory.accounts(db, companyId, ids);
    const person = (id: string) => ({ id, name: accounts.get(id)!.name });
    return rows.map((row) => ({
      id: row.id,
      delegator: person(row.delegatorId),
      delegate: person(row.delegateId),
      from: toDay(row.effectiveFrom),
      to: toDay(row.effectiveTo),
      subjectType: row.subjectType as ApprovalSubjectType | null,
    }));
  }

  private record(
    tx: Db,
    actor: UserActor,
    action: 'created' | 'revoked',
    row: ApprovalDelegation,
  ): Promise<void> {
    const { id, companyId, delegateId, effectiveFrom, effectiveTo, subjectType } = row;
    return this.audit.record(
      tx,
      actor,
      `approval_delegation.${action}`,
      { type: 'approval_delegation', id, companyId },
      { delegateId, from: toDay(effectiveFrom), to: toDay(effectiveTo), subjectType },
    );
  }
}

const refused = (code: string, path: string, message: string) =>
  AppError.invalid(code, message, [{ path, message }]);
