import { BadRequestException, Injectable } from '@nestjs/common';
import type { OvertimePolicies, OvertimePolicy, SaveOvertimePolicy } from '@crewledger/contracts';
import { toDate, toDay, type Day } from '@crewledger/dates';
import type { Db, OvertimePolicy as PolicyRow } from '@crewledger/db';
import { AccessService } from '../../platform/access.service';
import type { UserActor } from '../../platform/actor';
import { PrismaService } from '../../platform/prisma.service';
import { AuditService } from '../audit';
import { CompaniesService } from '../companies';

/**
 * For companies that have not chosen anything. Do not change it. Payroll divides old weeks
 * again when it corrects a period, and would pay people the difference.
 */
export const STANDARD_POLICY: OvertimePolicy = {
  from: null,
  weeklyThresholdMinutes: 40 * 60,
  dailyMinimumMinutes: 0,
  restDays: [6, 7],
};

@Injectable()
export class OvertimePoliciesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly companies: CompaniesService,
  ) {}

  /** For everyone, because it is about their own time. */
  async read(actor: UserActor): Promise<OvertimePolicies> {
    this.access.assertCompany(actor, 'company.read');
    return this.describe(this.prisma.client, actor);
  }

  /**
   * Only from a later day on. No week that starts then exists yet, so this never changes time
   * that someone has entered, let alone time that was approved or paid.
   *
   * Takes the place of what was planned for that day and after it.
   */
  async save(actor: UserActor, { from, ...policy }: SaveOvertimePolicy): Promise<OvertimePolicies> {
    this.access.assertCompany(actor, 'overtime_policy.update');
    const { companyId, today } = actor;
    if (from <= today) {
      throw new BadRequestException('Choose a day after today. Weeks until then keep their rules');
    }
    return this.prisma.transaction(async (tx) => {
      // Two admins may save at once, and the audit log has to say what each of them replaced.
      await this.companies.lock(tx, companyId);
      const later = { companyId, effectiveFrom: { gte: toDate(from) } };
      const replaced = await tx.overtimePolicy.findMany({
        where: later,
        orderBy: { effectiveFrom: 'asc' },
      });
      await tx.overtimePolicy.deleteMany({ where: later });
      await tx.overtimePolicy.create({
        data: { companyId, effectiveFrom: toDate(from), ...policy },
      });
      const target = { type: 'company', id: companyId, companyId };
      await this.audit.record(tx, actor, 'overtime_policy.changed', target, {
        from,
        ...policy,
        replaced: replaced.map((row) => ({ ...toPolicy(row) })),
      });
      return this.describe(tx, actor);
    });
  }

  /** The rules for a week, which are the ones that hold on its first day. */
  async forWeek(db: Db, companyId: string, weekStart: Day): Promise<OvertimePolicy> {
    const row = await db.overtimePolicy.findFirst({
      where: { companyId, effectiveFrom: { lte: toDate(weekStart) } },
      orderBy: { effectiveFrom: 'desc' },
    });
    return row ? toPolicy(row) : STANDARD_POLICY;
  }

  private async describe(db: Db, { companyId, today }: UserActor): Promise<OvertimePolicies> {
    const planned = await db.overtimePolicy.findMany({
      where: { companyId, effectiveFrom: { gt: toDate(today) } },
      orderBy: { effectiveFrom: 'asc' },
    });
    return {
      current: await this.forWeek(db, companyId, today),
      planned: planned.map(toPolicy),
    };
  }
}

const toPolicy = (row: PolicyRow): OvertimePolicy => ({
  from: toDay(row.effectiveFrom),
  weeklyThresholdMinutes: row.weeklyThresholdMinutes,
  dailyMinimumMinutes: row.dailyMinimumMinutes,
  restDays: row.restDays,
});
