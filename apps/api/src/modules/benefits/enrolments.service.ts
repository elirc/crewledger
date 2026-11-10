import { Injectable } from '@nestjs/common';
import type { ChooseBenefit, EnrolmentList } from '@crewledger/contracts';
import { contains, toDate, toDay, type Day, type DayRange } from '@crewledger/dates';
import type { Db } from '@crewledger/db';
import { AccessService } from '../../platform/access.service';
import type { UserActor } from '../../platform/actor';
import { Clock } from '../../platform/clock';
import { Outbox } from '../../platform/events';
import { PrismaService } from '../../platform/prisma.service';
import { AppError } from '../../platform/problem';
import { changeHistory, PeopleService, type DatedTable } from '../people';
import { choosingOn, enrolledDays, later, type Choosing } from './enrolled-days';
import { lockPlan } from './plans.service';
import { describeWindow } from './windows.service';

/**
 * Who is in which plan. This can say something about someone's health, so nothing here goes into
 * the audit log, which company admins read. The rows themselves say who chose what, and when.
 */
@Injectable()
export class EnrolmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly clock: Clock,
    private readonly outbox: Outbox,
    private readonly people: PeopleService,
  ) {}

  /**
   * An end that is only planned is in here too. Everyone with `enrolment.read` for someone also
   * has `employee.read_private`, which is what it takes to know their last day.
   */
  async list(actor: UserActor, employeeId: string): Promise<EnrolmentList> {
    await this.access.assert(actor, 'enrolment.read', employeeId);
    const { companyId, today } = actor;
    const db = this.prisma.client;
    const employment = await this.people.employment(companyId, employeeId);
    const rows = await db.benefitEnrolment.findMany({
      where: { companyId, employeeId, supersededAt: null },
      orderBy: [{ effectiveFrom: 'asc' }, { plan: { name: 'asc' } }],
      include: { plan: true },
    });
    const open = await openFor(db, companyId, employment, today);
    const choosing = open && contains(employment, open.startsOn) ? open : null;
    return {
      items: enrolledDays(rows, employment).map(({ plan: { id, code, name, kind }, from, to }) => ({
        plan: { id, code, name, kind },
        from,
        to,
      })),
      ...(employeeId === actor.employeeId && { choosing }),
    };
  }

  /**
   * Counts from the first possible day on, and says nothing about the days before it. Repeating
   * a choice changes nothing.
   */
  async choose(actor: UserActor, { planId, enrolled }: ChooseBenefit): Promise<EnrolmentList> {
    const { companyId, employeeId, today, userId: recordedBy } = actor;
    if (!employeeId) throw AppError.notFound('Your employee record');
    await this.access.assert(actor, 'enrolment.update', employeeId);

    await this.prisma.transaction(async (tx) => {
      const employment = await this.people.lockEmployment(tx, companyId, employeeId);
      const plan = await lockPlan(tx, companyId, planId);
      const choosing = await openFor(tx, companyId, employment, today);
      if (!choosing) {
        throw AppError.conflict(
          'enrolment_closed',
          'You can choose benefits in your first 30 days here, and while an enrolment window is open',
        );
      }
      const { startsOn } = choosing;
      if (!contains(employment, startsOn)) {
        throw AppError.conflict(
          'leaving_before',
          `This choice would count from ${startsOn} on, and you do not work here any more by then`,
        );
      }
      // A plan that begins later can be chosen already. Leaving it before that means never.
      const from = enrolled ? later(startsOn, toDay(plan.activeFrom)) : startsOn;
      if (enrolled) assertOffered(plan.activeTo && toDay(plan.activeTo), from, employment);

      const changed = await changeHistory(tx, this.clock, choices(tx, planId), {
        companyId,
        employeeId,
        days: { from, to: null },
        fact: enrolled ? { planId } : null,
        recordedBy,
      });
      if (!changed) return;
      await this.outbox.publish(tx, companyId, 'enrolment.changed', {
        employeeId,
        effectiveFrom: from,
        effectiveTo: null,
      });
    });
    return this.list(actor, employeeId);
  }
}

async function openFor(
  db: Db,
  companyId: string,
  employment: DayRange,
  today: Day,
): Promise<Choosing | null> {
  const windows = await db.enrolmentWindow.findMany({
    where: { companyId, opensOn: { lte: toDate(today) }, closesOn: { gt: toDate(today) } },
  });
  return choosingOn(today, employment, windows.map(describeWindow));
}

function assertOffered(activeTo: Day | null, from: Day, employment: DayRange): void {
  if (contains(employment, from) && (activeTo === null || from < activeTo)) return;
  throw AppError.conflict(
    'plan_not_offered',
    `You cannot be in this plan on ${from}, which is the first day that your choice would count`,
  );
}

/**
 * The rows of one person and one plan. Each plan has a history of its own, because people are in
 * several at once.
 */
const choices = (db: Db, planId: string): DatedTable<{ planId: string }> => ({
  outlastsEmployment: true,
  rows: async (whose) => {
    const rows = await db.benefitEnrolment.findMany({
      where: { ...whose, planId, supersededAt: null },
      orderBy: { effectiveFrom: 'asc' },
    });
    return rows.map((row) => ({ ...row, endsWithEmployment: false }));
  },
  fact: (row) => ({ planId: row.planId }),
  decision: (row) => ({ planId: row.planId }),
  supersede: (whose, ids, supersededAt) =>
    db.benefitEnrolment.updateMany({
      where: { ...whose, id: { in: ids } },
      data: { supersededAt },
    }),
  insert: (versions) =>
    db.benefitEnrolment.createMany({
      data: versions.map(({ endsWithEmployment: _never, ...version }) => version),
    }),
});
