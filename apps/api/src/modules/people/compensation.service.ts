import { Injectable } from '@nestjs/common';
import type { Compensation } from '@crewledger/contracts';
import { intersect, toDate, type Day, type DayRange } from '@crewledger/dates';
import type { Db, PayType } from '@crewledger/db';
import { Clock } from '../../platform/clock';
import { Outbox } from '../../platform/events';
import { inForceOn } from '../../platform/history';
import { PrismaService } from '../../platform/prisma.service';
import { CompaniesService } from '../companies';
import { changeHistory, datesOf, daysOf, pay, type PayFact, type Whose } from './dated-change';

export interface PayTerms {
  payType: PayType;
  /** For a whole year when salaried, for one hour otherwise. In the company's currency. */
  amountMinor: number;
  overtimeEligible: boolean;
}

export interface PayChange extends PayTerms, Whose {
  effectiveFrom: Day;
  /** Null means from then on, and replaces later changes that were entered before. */
  effectiveTo: Day | null;
  reason: string;
  /** The user who asked for it. */
  recordedBy: string | null;
}

/** Days of a period with the same pay. Never open, because a period has an end. */
export interface PaySegment extends PayTerms {
  from: Day;
  to: Day;
}

/**
 * What people are paid. Nothing here checks who is asking, so call `AccessService` for
 * `compensation.read` before you show any of it to someone.
 */
@Injectable()
export class CompensationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly outbox: Outbox,
    private readonly companies: CompaniesService,
  ) {}

  /** For a change that has been approved. Nobody should be able to reach this without that. */
  async recordChange(tx: Db, change: PayChange): Promise<void> {
    const { companyId, employeeId, effectiveFrom, effectiveTo, recordedBy } = change;
    const { payType, amountMinor, overtimeEligible, reason } = change;
    const changed = await changeHistory(tx, this.clock, pay(tx), {
      companyId,
      employeeId,
      days: { from: effectiveFrom, to: effectiveTo },
      fact: {
        payType,
        annualSalaryMinor: payType === 'salaried' ? amountMinor : null,
        hourlyRateMinor: payType === 'hourly' ? amountMinor : null,
        overtimeEligible,
        reason,
      },
      recordedBy,
    });
    if (!changed) return;
    await this.outbox.publish(tx, companyId, 'compensation.changed', {
      employeeId,
      effectiveFrom,
      effectiveTo,
    });
  }

  /**
   * How a period is split for payroll, by employee and oldest first. A new segment starts
   * wherever a record starts, also when the amount stays the same, because the payroll
   * specification says so. Days without pay are in no segment, and someone without any has an
   * empty list.
   */
  async ratesBetween(
    companyId: string,
    employeeIds: string[],
    from: Day,
    to: Day,
    db: Db = this.prisma.client,
  ): Promise<Map<string, PaySegment[]>> {
    const rows = await db.compensationRecord.findMany({
      where: {
        companyId,
        employeeId: { in: employeeIds },
        supersededAt: null,
        effectiveFrom: { lt: toDate(to) },
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: toDate(from) } }],
      },
      orderBy: { effectiveFrom: 'asc' },
    });
    const period: DayRange = { from, to };
    const segments = new Map<string, PaySegment[]>(employeeIds.map((id) => [id, []]));
    for (const row of rows) {
      const days = intersect(daysOf(row), period);
      if (days)
        segments.get(row.employeeId)!.push({ from: days.from, to: days.to!, ...terms(row) });
    }
    return segments;
  }

  /** Null when the person had no pay on that day. */
  async payOn(companyId: string, employeeId: string, day: Day): Promise<Compensation | null> {
    const row = await this.prisma.client.compensationRecord.findFirst({
      where: { companyId, employeeId, ...inForceOn(day) },
    });
    return row && this.describe(row, await this.currencyOf(companyId));
  }

  /** The current version of history, oldest first. */
  async records(whose: Whose) {
    const rows = await pay(this.prisma.client).rows(whose);
    const currency = await this.currencyOf(whose.companyId);
    return rows.map((row) => ({ ...this.describe(row, currency), ...datesOf(row) }));
  }

  private async currencyOf(companyId: string): Promise<string> {
    return (await this.companies.details(companyId)).currency;
  }

  private describe(row: PayFact, currency: string): Compensation {
    const { payType, amountMinor, overtimeEligible } = terms(row);
    return { payType, rate: { amountMinor, currency }, overtimeEligible, reason: row.reason };
  }
}

/** The database makes sure that exactly one of the two amounts is there. */
const terms = (row: PayFact): PayTerms => ({
  payType: row.payType,
  amountMinor: (row.annualSalaryMinor ?? row.hourlyRateMinor)!,
  overtimeEligible: row.overtimeEligible,
});
