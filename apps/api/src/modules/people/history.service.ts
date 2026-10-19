import { Injectable } from '@nestjs/common';
import type {
  EmployeeAsOf,
  EmployeeHistory,
  HistoryQuery,
  Job,
  JobChange,
  ManagerChange,
} from '@crewledger/contracts';
import { overlaps, type Day } from '@crewledger/dates';
import { AccessService } from '../../platform/access.service';
import type { UserActor } from '../../platform/actor';
import { Clock } from '../../platform/clock';
import { Outbox } from '../../platform/events';
import { inForceOn } from '../../platform/history';
import { PrismaService } from '../../platform/prisma.service';
import { AppError } from '../../platform/problem';
import { AuditService } from '../audit';
import { OrgService } from '../org';
import { CompensationService } from './compensation.service';
import {
  changeHistory,
  datesOf,
  daysOf,
  jobs,
  lockEmployment,
  managers,
  withinEmployment,
  type JobFact,
  type Whose,
} from './dated-change';
import { PeopleService } from './people.service';
import { assertCanReportTo, lockReportingLines } from './reporting-lines';

const person = { select: { id: true, firstName: true, lastName: true } } as const;

/** Someone's job, manager and pay on other days than today, and changes to the first two. */
@Injectable()
export class HistoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly clock: Clock,
    private readonly outbox: Outbox,
    private readonly audit: AuditService,
    private readonly org: OrgService,
    private readonly people: PeopleService,
    private readonly compensation: CompensationService,
  ) {}

  async list(actor: UserActor, id: string, kind: HistoryQuery['kind']): Promise<EmployeeHistory> {
    const permission = kind === 'compensation' ? 'compensation.read' : 'employee.read';
    await this.access.assert(actor, permission, id);
    const seesPlans = await this.access.can(actor, 'employee.read_private', id);
    const show = <T extends Dates>(entries: T[]) =>
      (seesPlans ? entries : withoutPlans(entries, actor.today)).reverse();

    const whose = { companyId: actor.companyId, employeeId: id };
    switch (kind) {
      case 'job':
        return { kind, items: show(await this.jobEntries(whose)) };
      case 'manager':
        return { kind, items: show(await this.managerEntries(whose)) };
      case 'compensation':
        return { kind, items: show(await this.compensation.records(whose)) };
    }
  }

  async asOf(actor: UserActor, id: string, day: Day): Promise<EmployeeAsOf> {
    const isPlan = day > actor.today;
    await this.access.assert(actor, isPlan ? 'employee.read_private' : 'employee.read', id);
    const { companyId } = actor;
    const [job, assignment, seesPay] = await Promise.all([
      this.people.jobOn(companyId, id, day),
      this.prisma.client.managerAssignment.findFirst({
        where: { companyId, employeeId: id, ...inForceOn(day) },
        select: { manager: person },
      }),
      this.access.can(actor, 'compensation.read', id),
    ]);
    const [described] = await this.describe(companyId, job ? [job] : []);
    return {
      day,
      job: described ?? null,
      manager: assignment && named(assignment.manager),
      ...(seesPay && { compensation: await this.compensation.payOn(companyId, id, day) }),
    };
  }

  /**
   * Looking after a department opens the pay of the people in it. So nobody puts someone into
   * their own departments, on any day, the same as for moving a whole department.
   */
  async changeJob(actor: UserActor, id: string, change: JobChange): Promise<EmployeeHistory> {
    const { effectiveFrom, effectiveTo, ...fact } = change;
    await this.access.assert(actor, 'employee.update', id);
    await this.access.assertDepartment(actor, 'employee.update', fact.departmentId);
    const whose = { companyId: actor.companyId, employeeId: id };

    await this.prisma.transaction(async (tx) => {
      const employment = await lockEmployment(tx, whose);
      const days = withinEmployment(employment, { from: effectiveFrom, to: effectiveTo });
      const before = (await jobs(tx).rows(whose)).filter((row) => overlaps(daysOf(row), days));

      const own = await this.org.ownDepartments(tx, actor);
      if (own.has(fact.departmentId) && before.some((row) => !own.has(row.departmentId))) {
        throw new AppError(
          403,
          'own_departments',
          'Someone else has to move a person into the departments you look after',
        );
      }
      // Someone keeps a position that was archived while they had it, for example when only
      // their hours change.
      const given = (key: 'departmentId' | 'positionId') =>
        before.length > 0 && before.every((row) => row[key] === fact[key]) ? undefined : fact[key];
      await this.org.assertOpen(tx, actor.companyId, {
        departmentId: given('departmentId'),
        positionId: given('positionId'),
      });

      const recordedBy = actor.userId;
      const planned = { ...whose, days, fact, recordedBy };
      if (!(await changeHistory(tx, this.clock, jobs(tx), planned))) return;
      const target = { type: 'employee', id, companyId: actor.companyId };
      await this.audit.record(tx, actor, 'job.changed', target, change);
      await this.outbox.publish(tx, actor.companyId, 'job.changed', {
        employeeId: id,
        effectiveFrom,
        effectiveTo,
      });
    });
    return this.list(actor, id, 'job');
  }

  async changeManager(
    actor: UserActor,
    id: string,
    change: ManagerChange,
  ): Promise<EmployeeHistory> {
    const { effectiveFrom, effectiveTo, managerId } = change;
    await this.access.assert(actor, 'employee.update', id);
    const whose = { companyId: actor.companyId, employeeId: id };

    await this.prisma.transaction(async (tx) => {
      await lockReportingLines(tx, actor.companyId);
      const employment = await lockEmployment(tx, whose);
      const days = withinEmployment(employment, { from: effectiveFrom, to: effectiveTo });
      if (managerId !== null) {
        await assertCanReportTo(tx, whose, managerId, days, actor.employeeId);
      }
      const fact = managerId === null ? null : { managerId };
      const planned = { ...whose, days, fact, recordedBy: actor.userId };
      if (!(await changeHistory(tx, this.clock, managers(tx), planned))) return;
      const target = { type: 'employee', id, companyId: actor.companyId };
      await this.audit.record(tx, actor, 'manager.changed', target, change);
    });
    return this.list(actor, id, 'manager');
  }

  private async jobEntries(whose: Whose) {
    const rows = await jobs(this.prisma.client).rows(whose);
    const described = await this.describe(whose.companyId, rows);
    return rows.map((row, index) => ({ ...described[index]!, ...datesOf(row) }));
  }

  private async managerEntries(whose: Whose) {
    const rows = await this.prisma.client.managerAssignment.findMany({
      where: { ...whose, supersededAt: null },
      orderBy: { effectiveFrom: 'asc' },
      select: { effectiveFrom: true, effectiveTo: true, manager: person },
    });
    return rows.map((row) => ({ manager: named(row.manager), ...datesOf(row) }));
  }

  private async describe(companyId: string, rows: JobFact[]): Promise<Job[]> {
    const labels = await this.org.labels(companyId, {
      departmentIds: rows.map((row) => row.departmentId),
      positionIds: rows.map((row) => row.positionId),
    });
    return rows.map(({ departmentId, positionId, employmentType, weeklyMinutes }) => ({
      department: { id: departmentId, name: labels.get(departmentId)! },
      position: { id: positionId, title: labels.get(positionId)! },
      employmentType,
      weeklyMinutes,
    }));
  }
}

interface Dates {
  effectiveFrom: Day;
  effectiveTo: Day | null;
}

/**
 * Colleagues may know what has been, and what is. That something is about to change, or that
 * someone is about to leave, is not for them to find here.
 */
function withoutPlans<T extends Dates>(entries: T[], today: Day): T[] {
  return entries
    .filter((entry) => entry.effectiveFrom <= today)
    .map((entry) =>
      entry.effectiveTo !== null && entry.effectiveTo > today
        ? { ...entry, effectiveTo: null }
        : entry,
    );
}

const named = ({
  id,
  firstName,
  lastName,
}: {
  id: string;
  firstName: string;
  lastName: string;
}) => ({
  id,
  name: `${firstName} ${lastName}`,
});
