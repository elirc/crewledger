import { Injectable } from '@nestjs/common';
import type { PayDetailsChange, PayDetailsOverview, PensionChoice } from '@crewledger/contracts';
import { contains, intersect, type Day, type DayRange } from '@crewledger/dates';
import { schemeFor } from '@crewledger/payroll-calc';
import { AccessService } from '../../platform/access.service';
import type { UserActor } from '../../platform/actor';
import { Clock } from '../../platform/clock';
import { PrismaService } from '../../platform/prisma.service';
import { AppError } from '../../platform/problem';
import { AuditService } from '../audit';
import {
  changeHistory,
  datesOf,
  daysOf,
  lockEmployment,
  withinEmployment,
  type DatedTable,
} from '../people';
import { payDetails, payDetailsFact, type PayDetailsFact } from './dated-tables';

/** Someone's levy category and pension rate, on any day. */
@Injectable()
export class PayDetailsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly clock: Clock,
    private readonly audit: AuditService,
  ) {}

  async read(actor: UserActor, employeeId: string): Promise<PayDetailsOverview> {
    await this.access.assert(actor, 'pay_details.read', employeeId);
    const { companyId, today } = actor;
    const rows = await payDetails(this.prisma.client).rows({ companyId, employeeId });
    const now = rows.find((row) => contains(daysOf(row), today));
    const { pension } = schemeFor(today);
    return {
      current: now ? payDetailsFact(now) : STANDARD,
      items: rows.map((row) => ({ ...payDetailsFact(row), ...datesOf(row) })).reverse(),
      standardPensionRateBps: pension.defaultBps,
      maxPensionRateBps: pension.maxBps,
    };
  }

  /** For the person. Days that have been may be paid already, so only payroll changes those. */
  async choosePension(
    actor: UserActor,
    { pensionRateBps, effectiveFrom, replacesLater }: PensionChoice,
  ): Promise<PayDetailsOverview> {
    const { employeeId, today } = actor;
    if (!employeeId) throw AppError.notFound('Your employee record');
    await this.access.assert(actor, 'pay_details.update', employeeId);
    if (effectiveFrom < today) {
      const message = 'Choose today or a later day';
      throw AppError.invalid('starts_in_the_past', message, [{ path: 'effectiveFrom', message }]);
    }
    const days = { from: effectiveFrom, to: null };
    return this.record(actor, employeeId, { days, fields: { pensionRateBps }, replacesLater });
  }

  /** For payroll admins, also for days that have been. A correction run pays the difference. */
  async change(
    actor: UserActor,
    employeeId: string,
    { effectiveFrom, effectiveTo, replacesLater, ...fields }: PayDetailsChange,
  ): Promise<PayDetailsOverview> {
    await this.access.assert(actor, 'pay_details.update', employeeId);
    // The permission covers people's own details too, and nobody chooses their levy category.
    this.access.assertCompany(actor, 'pay_details.update');
    const days = { from: effectiveFrom, to: effectiveTo };
    return this.record(actor, employeeId, { days, fields, replacesLater });
  }

  /**
   * The person chooses one of the two fields and payroll the other. So each change keeps what
   * the other field is on every single day, also when it is planned to be different later.
   */
  private async record(
    actor: UserActor,
    employeeId: string,
    { days, fields, replacesLater }: Change,
  ): Promise<PayDetailsOverview> {
    const { companyId, today, userId: recordedBy } = actor;
    assertPensionRate(fields.pensionRateBps, today);
    const whose = { companyId, employeeId };
    await this.prisma.transaction(async (tx) => {
      withinEmployment(await lockEmployment(tx, whose), days);
      const table = payDetails(tx);
      const parts = partsOf(days, await table.rows(whose));
      if (!replacesLater) assertNothingLater(parts, fields);
      // One moment for all parts, because it is one change.
      const at = this.clock.now();
      const clock = { now: () => at };
      let changed = false;
      for (const part of parts) {
        const fact = { ...part.fact, ...fields };
        const change = { ...whose, days: part.days, fact, recordedBy };
        if (await changeHistory(tx, clock, table, change)) changed = true;
      }
      if (!changed) return;
      // Company admins read this, so it says which field and not what is in it.
      const target = { type: 'employee', id: employeeId, companyId };
      await this.audit.record(tx, actor, 'pay_details.changed', target, {
        fields: Object.keys(fields),
        effectiveFrom: days.from,
        effectiveTo: days.to,
      });
    });
    return this.read(actor, employeeId);
  }
}

interface Change {
  days: DayRange;
  fields: Partial<PayDetailsFact>;
  replacesLater?: boolean;
}

/** For days about which nobody has said anything. */
const STANDARD: PayDetailsFact = { levyCategory: 'A', pensionRateBps: null };

interface Part {
  days: DayRange;
  fact: PayDetailsFact;
}

/** Cuts days wherever something else is true. The rows are in order and do not overlap. */
function partsOf(
  days: DayRange,
  rows: Awaited<ReturnType<DatedTable<PayDetailsFact>['rows']>>,
): Part[] {
  const parts: Part[] = [];
  let from: Day | null = days.from;
  for (const row of rows) {
    const shared = intersect(daysOf(row), days);
    if (!shared || from === null) continue;
    if (from < shared.from) parts.push({ days: { from, to: shared.from }, fact: STANDARD });
    parts.push({ days: shared, fact: payDetailsFact(row) });
    from = shared.to;
  }
  if (from !== null && from !== days.to) {
    parts.push({ days: { from, to: days.to }, fact: STANDARD });
  }
  return parts;
}

/** Looks only at the fields that change. The other one stays what it is on every day. */
function assertNothingLater(parts: Part[], fields: Partial<PayDetailsFact>): void {
  const changing = Object.keys(fields) as (keyof PayDetailsFact)[];
  const later = parts.find(({ fact }, index) => {
    const before = parts[index - 1]?.fact;
    return before && changing.some((key) => fact[key] !== before[key] && fact[key] !== fields[key]);
  });
  if (!later) return;
  throw AppError.conflict(
    'later_pay_details',
    `There is another change on ${later.days.from}, and this one would replace it`,
  );
}

/** The calculator refuses a higher rate, and then the whole run would stop at this person. */
function assertPensionRate(rateBps: number | null | undefined, today: Day): void {
  if (!rateBps || rateBps <= schemeFor(today).pension.maxBps) return;
  const message = 'This is above the highest rate';
  throw AppError.invalid('pension_rate_too_high', message, [{ path: 'pensionRateBps', message }]);
}
