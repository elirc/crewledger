import { Injectable } from '@nestjs/common';
import type { Compensation } from '@crewledger/contracts';
import { intersect, toDate, toDay, type Day, type DayRange } from '@crewledger/dates';
import type { Db, PayType } from '@crewledger/db';
import { Clock } from '../../platform/clock';
import { Outbox } from '../../platform/events';
import { employedOn, inForceOn } from '../../platform/history';
import { PrismaService } from '../../platform/prisma.service';
import { AppError } from '../../platform/problem';
import { AuditService } from '../audit';
import { CompaniesService } from '../companies';
import {
  changeHistory,
  datesOf,
  daysOf,
  lockEmployment,
  pay,
  withinEmployment,
  type PayFact,
  type Whose,
} from './dated-change';

export interface PayTerms {
  payType: PayType;
  /** For a whole year when salaried, for one hour otherwise. In the company's currency. */
  amountMinor: number;
  overtimeEligible: boolean;
}

export interface PayChange extends PayTerms, Whose {
  effectiveFrom: Day;
  /** Null means from then on. */
  effectiveTo: Day | null;
  /** Say so when other pay that starts on one of the later days has to go. */
  replacesLaterPay?: boolean;
  /** For HR and payroll. The person and their managers do not get to read it. */
  reason: string;
  /** The user who asked for it. The audit log names them. */
  recordedBy: string;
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
    private readonly audit: AuditService,
    private readonly companies: CompaniesService,
  ) {}

  /**
   * For a change that has been approved, and for the first pay of someone who is hired. Nobody
   * should be able to reach this in another way.
   *
   * Mark the approved change as applied in the same transaction, and check that first. Events
   * arrive more than once, and in any order. This method cannot tell a repeat from a new
   * decision to go back to an earlier amount, so it would undo what came in between.
   *
   * Refuses with `later_pay` when it would replace pay that starts later, for example because
   * two raises are applied in the wrong order.
   *
   * That does not help when both start on the same day. So do not apply a change when one that
   * was approved after it has been applied for this person already.
   */
  async recordChange(tx: Db, change: PayChange): Promise<void> {
    const { companyId, employeeId, effectiveFrom, effectiveTo, recordedBy } = change;
    const { payType, amountMinor, overtimeEligible, reason } = change;
    const whose = { companyId, employeeId };
    const days = { from: effectiveFrom, to: effectiveTo };
    if (!change.replacesLaterPay) await assertNoLaterPay(tx, whose, days, change);
    const changed = await changeHistory(tx, this.clock, pay(tx), {
      ...whose,
      days,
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
    // Company admins read the audit log, so it gets neither the amount nor the reason.
    const author = { type: 'user', userId: recordedBy } as const;
    const target = { type: 'employee', id: employeeId, companyId };
    await this.audit.record(tx, author, 'compensation.changed', target, {
      effectiveFrom,
      effectiveTo,
    });
    await this.outbox.publish(tx, companyId, 'compensation.changed', {
      employeeId,
      effectiveFrom,
      effectiveTo,
    });
  }

  /**
   * How a period is split for payroll, by employee and oldest first. A new segment starts only
   * where the pay is different, because each one is rounded. Days without pay or outside the
   * employment are in no segment, and someone without any has an empty list.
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
      include: { employee: { select: { startDate: true, endDate: true } } },
    });
    const segments = new Map<string, PaySegment[]>(employeeIds.map((id) => [id, []]));
    for (const { employee, ...row } of rows) {
      const employed = intersect(
        { from: toDay(employee.startDate), to: employee.endDate && toDay(employee.endDate) },
        { from, to },
      );
      const days = employed && intersect(daysOf(row), employed);
      if (!days) continue;
      const own = segments.get(row.employeeId)!;
      const next = { from: days.from, to: days.to!, ...termsOf(row) };
      const last = own.at(-1);
      if (last?.to === next.from && samePay(last, next))
        own[own.length - 1] = { ...last, to: next.to };
      else own.push(next);
    }
    return segments;
  }

  /** Null when the person had no pay on that day. */
  async payOn(companyId: string, employeeId: string, day: Day): Promise<Compensation | null> {
    const row = await this.prisma.client.compensationRecord.findFirst({
      where: { companyId, employeeId, employee: employedOn(day), ...inForceOn(day) },
    });
    return row && describe(row, await this.currencyOf(companyId));
  }

  /** The current version of history, oldest first. */
  async records(whose: Whose) {
    const rows = await pay(this.prisma.client).rows(whose);
    const currency = await this.currencyOf(whose.companyId);
    return rows.map((row) => ({ ...describe(row, currency), ...datesOf(row) }));
  }

  private async currencyOf(companyId: string): Promise<string> {
    return (await this.companies.details(companyId)).currency;
  }
}

/** The database makes sure that exactly one of the two amounts is there. */
const termsOf = (row: PayFact): PayTerms => ({
  payType: row.payType,
  amountMinor: (row.annualSalaryMinor ?? row.hourlyRateMinor)!,
  overtimeEligible: row.overtimeEligible,
});

const samePay = (a: PayTerms, b: PayTerms) =>
  a.payType === b.payType &&
  a.amountMinor === b.amountMinor &&
  a.overtimeEligible === b.overtimeEligible;

function describe(row: PayFact, currency: string): Compensation {
  const { payType, amountMinor, overtimeEligible } = termsOf(row);
  return { payType, rate: { amountMinor, currency }, overtimeEligible };
}

/** Later records with the same pay are fine, because nothing is lost with them. */
async function assertNoLaterPay(tx: Db, whose: Whose, change: DayRange, terms: PayTerms) {
  const days = withinEmployment(await lockEmployment(tx, whose), change);
  const later = (await pay(tx).rows(whose)).find((row) => {
    const { from } = daysOf(row);
    const replaced = from > days.from && (days.to === null || from < days.to);
    return replaced && !samePay(termsOf(row), terms);
  });
  if (!later) return;
  throw AppError.conflict(
    'later_pay',
    `Other pay has been recorded from ${daysOf(later).from} on, and this change would replace it`,
  );
}
