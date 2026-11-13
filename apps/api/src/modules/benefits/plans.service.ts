import { Injectable } from '@nestjs/common';
import type { BenefitPlanDetails, SaveBenefitPlan } from '@crewledger/contracts';
import { toDate, toDay, type Day, type DayRange } from '@crewledger/dates';
import { Prisma, type BenefitPlan, type Db } from '@crewledger/db';
import { money } from '@crewledger/money';
import { AccessService } from '../../platform/access.service';
import type { UserActor } from '../../platform/actor';
import { Outbox } from '../../platform/events';
import { PrismaService } from '../../platform/prisma.service';
import { AppError } from '../../platform/problem';
import { AuditService } from '../audit';
import { CompaniesService } from '../companies';
import { PeopleService } from '../people';
import { wouldAddSecond } from './enrolled-days';

type Field = keyof SaveBenefitPlan;

/** What can be different when people are in the plan already. */
const ALWAYS_OPEN: readonly Field[] = ['name', 'activeTo'];

@Injectable()
export class PlansService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly outbox: Outbox,
    private readonly audit: AuditService,
    private readonly companies: CompaniesService,
    private readonly people: PeopleService,
  ) {}

  /** Every plan, also the ones that are over or have yet to begin. */
  async list(actor: UserActor): Promise<BenefitPlanDetails[]> {
    this.access.assertCompany(actor, 'benefit_plan.read');
    const { companyId } = actor;
    const { currency } = await this.companies.details(companyId);
    const rows = await this.prisma.client.benefitPlan.findMany({
      where: { companyId },
      orderBy: [{ name: 'asc' }, { activeFrom: 'asc' }, { id: 'asc' }],
    });
    return rows.map((row) => describe(row, currency));
  }

  async create(actor: UserActor, input: SaveBenefitPlan): Promise<BenefitPlanDetails> {
    this.access.assertCompany(actor, 'benefit_plan.update');
    const { companyId } = actor;
    const { currency } = await this.companies.details(companyId);
    return orCodeTaken(() =>
      this.prisma.transaction(async (tx) => {
        const row = await tx.benefitPlan.create({ data: { companyId, ...columns(input) } });
        const { code, name, activeFrom, activeTo } = input;
        await this.audit.record(tx, actor, 'benefit_plan.created', target(row), {
          code,
          name,
          activeFrom,
          activeTo,
        });
        return describe(row, currency);
      }),
    );
  }

  /**
   * People agreed to have this premium taken from their pay, and a correction calculates old
   * periods again. So the terms stay as they are from the first choice on.
   */
  async update(actor: UserActor, id: string, input: SaveBenefitPlan): Promise<BenefitPlanDetails> {
    this.access.assertCompany(actor, 'benefit_plan.update');
    const { companyId } = actor;
    const { currency } = await this.companies.details(companyId);
    return orCodeTaken(() =>
      this.prisma.transaction(async (tx) => {
        // One change of the company's plans at a time, because `moveEnd` looks at the others.
        await this.companies.lock(tx, companyId);
        // Nobody can choose it until we are done, see `lockPlan`.
        await tx.$queryRaw`
          SELECT 1 FROM benefit_plans WHERE company_id = ${companyId}::uuid AND id = ${id}::uuid
          FOR UPDATE`;
        const key = { companyId_id: { companyId, id } };
        const row = await tx.benefitPlan.findUnique({ where: key });
        if (!row) throw planNotFound();
        const before = valuesOf(row);
        const fields = (Object.keys(before) as Field[]).filter(
          (field) => before[field] !== input[field],
        );
        if (fields.length === 0) return describe(row, currency);

        // A choice that was taken back before it counted leaves no current row.
        const enrolments = await tx.benefitEnrolment.count({
          where: { companyId, planId: id, supersededAt: null },
        });
        if (enrolments > 0) {
          assertTermsStay(fields);
          if (fields.includes('activeTo')) await this.moveEnd(tx, actor, row, input.activeTo);
        }
        const updated = await tx.benefitPlan.update({ where: key, data: columns(input) });
        await this.audit.record(tx, actor, 'benefit_plan.updated', target(row), {
          fields,
          ...(fields.includes('name') && { name: { from: before.name, to: input.name } }),
          ...(fields.includes('activeTo') && {
            activeTo: { from: before.activeTo, to: input.activeTo },
          }),
        });
        return describe(updated, currency);
      }),
    );
  }

  /** Everybody in the plan is out of it sooner, or stays in it for longer. */
  private async moveEnd(
    tx: Db,
    actor: UserActor,
    plan: BenefitPlan,
    to: Day | null,
  ): Promise<void> {
    const from = plan.activeTo && toDay(plan.activeTo);
    const [first, last = null] = [from, to].filter((day) => day !== null).sort();
    const days = { from: first!, to: last };
    if (days.from < actor.today) {
      const message = 'People were in this plan, so the days that are over cannot change';
      throw AppError.conflict('plan_days_are_over', message, [{ path: 'activeTo', message }]);
    }
    if (days.from === from) await this.assertNobodyGetsTwo(tx, actor, plan, days);
    await this.outbox.publish(tx, actor.companyId, 'enrolment.changed', {
      employeeId: null,
      effectiveFrom: days.from,
      effectiveTo: days.to,
    });
  }

  /**
   * People who knew that the plan would end have chosen what comes after it. With a later end they
   * would pay for both, and could not leave either before the next window.
   */
  private async assertNobodyGetsTwo(
    tx: Db,
    { companyId, today }: UserActor,
    { id: planId, kind }: BenefitPlan,
    added: DayRange,
  ): Promise<void> {
    const rows = await tx.benefitEnrolment.findMany({
      where: { companyId, plan: { kind }, supersededAt: null },
      orderBy: { effectiveFrom: 'asc' },
      include: { plan: true },
    });
    const choices = new Map<string, typeof rows>();
    for (const row of rows) {
      choices.set(row.employeeId, [...(choices.get(row.employeeId) ?? []), row]);
    }
    for (const [employeeId, theirs] of choices) {
      if (!wouldAddSecond(theirs, planId, added)) continue;
      const { to: lastDay } = await this.people.employment(companyId, employeeId, tx);
      // Until then it can be taken back, and they would be in both plans after all.
      if (lastDay !== null && lastDay <= today) continue;
      const message = `Someone who chose this plan has another ${kind} plan from ${added.from} on. Make a new plan instead`;
      throw AppError.conflict('plan_was_replaced', message, [{ path: 'activeTo', message }]);
    }
  }
}

export const planNotFound = () => AppError.notFound('The benefit plan');

/**
 * A plan that someone is about to choose, or not to have any more. Two people can choose at once,
 * but not while a plan is being changed. That can be any plan of the company, because whether one
 * may end later depends on who has chosen another.
 */
export async function lockPlan(tx: Db, companyId: string, id: string): Promise<BenefitPlan> {
  await tx.$queryRaw`
    SELECT 1 FROM benefit_plans WHERE company_id = ${companyId}::uuid FOR KEY SHARE`;
  const plan = await tx.benefitPlan.findUnique({ where: { companyId_id: { companyId, id } } });
  if (!plan) throw planNotFound();
  return plan;
}

const columns = ({ activeFrom, activeTo, ...rest }: SaveBenefitPlan) => ({
  ...rest,
  activeFrom: toDate(activeFrom),
  activeTo: activeTo === null ? null : toDate(activeTo),
});

const valuesOf = (row: BenefitPlan): SaveBenefitPlan => ({
  code: row.code,
  name: row.name,
  kind: row.kind,
  preTax: row.preTax,
  monthlyPremiumMinor: row.monthlyPremiumMinor,
  employerShareBps: row.employerShareBps,
  activeFrom: toDay(row.activeFrom),
  activeTo: row.activeTo && toDay(row.activeTo),
});

function describe(row: BenefitPlan, currency: string): BenefitPlanDetails {
  const { monthlyPremiumMinor, ...rest } = valuesOf(row);
  return { id: row.id, ...rest, monthlyPremium: money(monthlyPremiumMinor, currency) };
}

function assertTermsStay(fields: Field[]): void {
  const refused = fields.filter((field) => !ALWAYS_OPEN.includes(field));
  if (refused.length === 0) return;
  throw AppError.conflict(
    'plan_in_use',
    'Someone has chosen this plan, so only its name and its last day can change. Make a new plan for new terms',
    refused.map((path) => ({ path, message: 'Make a new plan to change this' })),
  );
}

const target = ({ id, companyId }: BenefitPlan) => ({ type: 'benefit_plan', id, companyId });

async function orCodeTaken<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw AppError.conflict('plan_code_taken', 'You already have a plan with this code', [
        { path: 'code', message: 'Choose another code' },
      ]);
    }
    throw error;
  }
}
