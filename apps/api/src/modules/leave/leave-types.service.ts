import { Injectable } from '@nestjs/common';
import type { CreateLeaveType, LeaveTypeDetails, UpdateLeaveType } from '@crewledger/contracts';
import { Prisma, type Db } from '@crewledger/db';
import { AccessService } from '../../platform/access.service';
import type { UserActor } from '../../platform/actor';
import { PrismaService } from '../../platform/prisma.service';
import { AppError } from '../../platform/problem';
import { AuditService } from '../audit';
import { CompaniesService } from '../companies';

export const typeFields = { id: true, code: true, name: true, paid: true } as const;
const withPolicy = {
  ...typeFields,
  policy: {
    select: {
      minutesPerYear: true,
      accruesMonthly: true,
      carryOverLimitMinutes: true,
      allowsNegative: true,
    },
  },
} satisfies Prisma.LeaveTypeSelect;

@Injectable()
export class LeaveTypesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly companies: CompaniesService,
  ) {}

  /** For everyone, because people choose from these and may know what they are entitled to. */
  async list(actor: UserActor): Promise<LeaveTypeDetails[]> {
    this.access.assertCompany(actor, 'company.read');
    const rows = await this.prisma.client.leaveType.findMany({
      where: { companyId: actor.companyId },
      orderBy: { name: 'asc' },
      select: withPolicy,
    });
    return rows.map(details);
  }

  async create(
    actor: UserActor,
    { name, paid, policy }: CreateLeaveType,
  ): Promise<LeaveTypeDetails> {
    this.access.assertCompany(actor, 'leave_policy.update');
    const { companyId } = actor;
    return orNameTaken(() =>
      this.prisma.transaction(async (tx) => {
        const { id } = await tx.leaveType.create({ data: { companyId, name, paid } });
        await tx.leavePolicy.create({ data: { companyId, typeId: id, ...policy } });
        await this.audit.record(tx, actor, 'leave_type.created', target(companyId, id), {
          name,
          paid,
          policy,
        });
        return this.read(tx, companyId, id);
      }),
    );
  }

  /** A policy counts from the next accrual on. What people have earned is theirs. */
  async update(
    actor: UserActor,
    id: string,
    { name, policy }: UpdateLeaveType,
  ): Promise<LeaveTypeDetails> {
    this.access.assertCompany(actor, 'leave_policy.update');
    const { companyId } = actor;
    return orNameTaken(() =>
      this.prisma.transaction(async (tx) => {
        // Two admins may save at once, and the audit log has to say what each of them replaced.
        await this.companies.lock(tx, companyId);
        const before = await this.read(tx, companyId, id);
        if (policy.accruesMonthly !== before.policy.accruesMonthly) {
          await this.assertNothingEarned(tx, companyId, id);
        }
        await tx.leaveType.update({ where: { companyId_id: { companyId, id } }, data: { name } });
        await tx.leavePolicy.update({
          where: { companyId_typeId: { companyId, typeId: id } },
          data: policy,
        });
        await this.audit.record(tx, actor, 'leave_type.updated', target(companyId, id), {
          from: { name: before.name, policy: before.policy },
          to: { name, policy },
        });
        return this.read(tx, companyId, id);
      }),
    );
  }

  /** Someone who has had the whole year would get the months on top of it, or the reverse. */
  private async assertNothingEarned(tx: Db, companyId: string, typeId: string): Promise<void> {
    const earned = await tx.leaveEntry.count({
      where: { companyId, account: { typeId }, kind: { in: ['grant', 'accrual'] } },
    });
    if (earned === 0) return;
    throw AppError.conflict(
      'leave_already_earned',
      'People have had leave of this type, so it has to go on by the month or by the year as before',
      [{ path: 'policy.accruesMonthly', message: 'Make a new type to change this' }],
    );
  }

  private async read(db: Db, companyId: string, id: string): Promise<LeaveTypeDetails> {
    const row = await db.leaveType.findUnique({
      where: { companyId_id: { companyId, id } },
      select: withPolicy,
    });
    if (!row) throw AppError.notFound('The leave type');
    return details(row);
  }
}

type Row = Prisma.LeaveTypeGetPayload<{ select: typeof withPolicy }>;

function details({ policy, ...type }: Row): LeaveTypeDetails {
  // Written together with the type, so a missing row is a bug and not a default.
  if (!policy) throw new Error(`leave type ${type.id} has no policy`);
  return { ...type, policy };
}

const target = (companyId: string, id: string) => ({ type: 'leave_type', id, companyId });

async function orNameTaken<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw AppError.conflict('leave_type_name_taken', 'You already have a type with this name', [
        { path: 'name', message: 'Choose another name' },
      ]);
    }
    throw error;
  }
}
