import { Injectable } from '@nestjs/common';
import type { EmployeeProfile, Hire, Termination } from '@crewledger/contracts';
import { toDate, todayIn, type Day } from '@crewledger/dates';
import { Prisma, type Db } from '@crewledger/db';
import { AccessService } from '../../platform/access.service';
import type { UserActor } from '../../platform/actor';
import { Clock } from '../../platform/clock';
import { DirectoryService } from '../../platform/directory.service';
import { Outbox } from '../../platform/events';
import { PrismaService } from '../../platform/prisma.service';
import { AppError } from '../../platform/problem';
import { AuditService } from '../audit';
import { CompaniesService } from '../companies';
import { IdentityService } from '../identity';
import { OrgService } from '../org';
import { CompensationService } from './compensation.service';
import {
  changeHistory,
  jobs,
  lockEmployment,
  managers,
  pay,
  reopenHistory,
  type Reopening,
  type Whose,
} from './dated-change';
import { PeopleService } from './people.service';
import { assertCanReportTo, lockReportingLines } from './reporting-lines';

/** The first and the last day of someone's employment, and what has to happen with them. */
@Injectable()
export class EmploymentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly clock: Clock,
    private readonly outbox: Outbox,
    private readonly directory: DirectoryService,
    private readonly audit: AuditService,
    private readonly companies: CompaniesService,
    private readonly identity: IdentityService,
    private readonly org: OrgService,
    private readonly people: PeopleService,
    private readonly compensation: CompensationService,
  ) {}

  /** Everything or nothing, because payroll would trip over someone without pay or a job. */
  async hire(actor: UserActor, input: Hire): Promise<EmployeeProfile> {
    const { job, managerId, compensation, createAccount, startDate, birthDate, ...person } = input;
    const { companyId, userId: recordedBy } = actor;
    await this.access.assertDepartment(actor, 'employee.hire', job.departmentId);

    const id = await this.prisma.transaction(async (tx) => {
      await lockReportingLines(tx, companyId);
      await this.org.assertOpen(tx, companyId, job);
      const employeeId = await createEmployee(tx, {
        ...person,
        companyId,
        number: await nextNumber(tx, companyId),
        startDate: toDate(startDate),
        birthDate: birthDate === null ? null : toDate(birthDate),
      });
      const whose = { companyId, employeeId };
      const always = { ...whose, days: { from: startDate, to: null }, recordedBy };
      await changeHistory(tx, this.clock, jobs(tx), { ...always, fact: job });
      if (managerId !== null) {
        await assertCanReportTo(tx, whose, managerId, always.days, actor.employeeId);
        await changeHistory(tx, this.clock, managers(tx), { ...always, fact: { managerId } });
      }
      await this.compensation.recordChange(tx, {
        ...whose,
        ...compensation,
        effectiveFrom: startDate,
        effectiveTo: null,
        reason: 'Hired',
        recordedBy,
      });
      if (createAccount) {
        const displayName = `${person.firstName} ${person.lastName}`;
        const account = { employeeId, email: person.workEmail, displayName };
        await this.identity.createAccount(tx, companyId, account).catch(nameTheField);
      }
      const target = { type: 'employee', id: employeeId, companyId };
      await this.audit.record(tx, actor, 'employee.hired', target, {
        startDate,
        ...job,
        managerId,
      });
      await this.outbox.publish(tx, companyId, 'employee.hired', { employeeId });
      await this.outbox.publish(tx, companyId, 'job.changed', {
        employeeId,
        effectiveFrom: startDate,
        effectiveTo: null,
      });
      return employeeId;
    });
    return this.people.profile(actor, id);
  }

  /** `endDate` is the first day someone is not employed any more. It may have passed already. */
  async terminate(
    actor: UserActor,
    id: string,
    { endDate, reason }: Termination,
  ): Promise<EmployeeProfile> {
    await this.assertMayEnd(actor, id);
    const { companyId, today, userId: recordedBy } = actor;
    const whose = { companyId, employeeId: id };

    await this.prisma.transaction(async (tx) => {
      // Nobody can be given to this manager while we check that nobody is left.
      await lockReportingLines(tx, companyId);
      const employment = await lockEmployment(tx, whose);
      if (employment.to !== null) {
        throw AppError.conflict(
          'already_leaving',
          'A last day has been recorded before. Take that back first',
        );
      }
      if (endDate <= employment.from) {
        const message = 'The last day cannot be before the first day of work';
        throw AppError.invalid('ends_before_start', message, [{ path: 'endDate', message }]);
      }
      await assertNoReports(tx, companyId, id, endDate);
      await this.assertAdminStays(tx, whose, endDate > today ? endDate : today);

      // One moment for all of it, by which undoTermination finds the rows again.
      const at = this.clock.now();
      const clock = { now: () => at };
      const nothing = { ...whose, days: { from: endDate, to: null }, fact: null, recordedBy };
      await changeHistory(tx, clock, jobs(tx), nothing);
      await changeHistory(tx, clock, managers(tx), nothing);
      await changeHistory(tx, clock, pay(tx), nothing);
      await tx.employee.update({
        where: { companyId_id: { companyId, id } },
        data: {
          endDate: toDate(endDate),
          endReason: reason,
          endRecordedAt: at,
          endRecordedBy: recordedBy,
        },
      });
      const target = { type: 'employee', id, companyId };
      await this.audit.record(tx, actor, 'employee.terminated', target, { endDate });
      await this.outbox.publish(tx, companyId, 'employee.terminated', { employeeId: id });
      await this.announce(tx, whose, endDate);
    });
    return this.people.profile(actor, id);
  }

  /** Until the last day is over. For what goes on after it, see `reopenHistory`. */
  async undoTermination(actor: UserActor, id: string): Promise<EmployeeProfile> {
    await this.assertMayEnd(actor, id);
    const { companyId, userId: recordedBy } = actor;
    const whose = { companyId, employeeId: id };
    const { timeZone } = await this.companies.details(companyId);

    await this.prisma.transaction(async (tx) => {
      await lockReportingLines(tx, companyId);
      const { to: endDate } = await lockEmployment(tx, whose);
      const where = { companyId_id: { companyId, id } };
      const { endRecordedAt } = await tx.employee.findUniqueOrThrow({
        where,
        select: { endRecordedAt: true },
      });
      if (endDate === null || endRecordedAt === null) {
        throw AppError.conflict('not_leaving', 'No last day has been recorded for this person');
      }
      // Not the day on which the request came in. The account is closed right after midnight.
      if (endDate <= todayIn(timeZone, this.clock.now())) {
        throw AppError.conflict('already_left', 'This person has left already');
      }
      await tx.employee.update({
        where,
        data: { endDate: null, endReason: null, endRecordedAt: null, endRecordedBy: null },
      });
      const reopening: Reopening = { ...whose, endDate, endRecordedAt, recordedBy };
      const job = await reopenHistory(tx, this.clock, jobs(tx), reopening);
      for (const { fact, days } of job.reopened) {
        // The person was not in this department when it was archived, because they were leaving.
        if (days.from >= endDate) await this.org.assertOpen(tx, companyId, fact);
      }
      const manager = await reopenHistory(tx, this.clock, managers(tx), reopening);
      for (const { fact, days } of manager.reopened) {
        await assertCanReportTo(tx, whose, fact.managerId, days);
      }
      const compensation = await reopenHistory(tx, this.clock, pay(tx), reopening);
      const target = { type: 'employee', id, companyId };
      // Someone approved those plans, so it has to be possible to find out that they are gone.
      await this.audit.record(tx, actor, 'employee.termination_undone', target, {
        endDate,
        notRestored: {
          job: job.notRestored,
          manager: manager.notRestored,
          compensation: compensation.notRestored,
        },
      });
      await this.outbox.publish(tx, companyId, 'employee.termination_undone', { employeeId: id });
      await this.announce(tx, whose, endDate);
    });
    return this.people.profile(actor, id);
  }

  /** Otherwise a company admin who was dismissed could take that back. */
  private async assertMayEnd(actor: UserActor, id: string) {
    await this.access.assert(actor, 'employee.terminate', id);
    if (id !== actor.employeeId) return;
    throw new AppError(403, 'own_employment', 'Someone else has to do this for you');
  }

  /**
   * Only a company admin can make someone a company admin, so the last one cannot be replaced.
   * Others who are leaving as well do not count, whoever goes first.
   */
  private async assertAdminStays(tx: Db, { companyId, employeeId }: Whose, day: Day) {
    const admins = await this.directory.holdersOf(tx, companyId, 'company_admin', day);
    const ids = admins.map((admin) => admin.employeeId);
    // An account without an employee record has no last day.
    if (!ids.includes(employeeId) || ids.includes(null)) return;
    const others = ids.filter((id) => id !== null && id !== employeeId) as string[];
    const staying = await tx.employee.count({
      where: { companyId, id: { in: others }, endDate: null },
    });
    if (staying > 0) return;
    throw AppError.conflict(
      'last_company_admin',
      'No other company admin is staying. Give someone else the role first',
    );
  }

  /** Reporting and payroll only listen to changes of the job and the pay. */
  private async announce(tx: Db, { companyId, employeeId }: Whose, effectiveFrom: Day) {
    const days = { employeeId, effectiveFrom, effectiveTo: null };
    await this.outbox.publish(tx, companyId, 'job.changed', days);
    await this.outbox.publish(tx, companyId, 'compensation.changed', days);
  }
}

async function createEmployee(tx: Db, data: Prisma.EmployeeUncheckedCreateInput): Promise<string> {
  try {
    return (await tx.employee.create({ data, select: { id: true } })).id;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const message =
        'Someone in the company has this work email address already, or had it before they left';
      throw AppError.conflict('work_email_taken', message, [{ path: 'workEmail', message }]);
    }
    throw error;
  }
}

/** The employee is new, so it can only be the address that has an account. */
function nameTheField(error: unknown): never {
  if (!(error instanceof AppError) || error.code !== 'account_exists') throw error;
  const message =
    'This email address already has an account, which may be closed. Use another address';
  throw AppError.conflict(error.code, message, [{ path: 'workEmail', message }]);
}

/**
 * Goes on from the highest number in the company, in the same style. Two people do not get the
 * same one, because every hire holds the lock on the reporting lines.
 */
async function nextNumber(tx: Db, companyId: string): Promise<string> {
  const [last] = await tx.$queryRaw<{ number: string }[]>`
    SELECT number FROM employees
    WHERE company_id = ${companyId}::uuid AND number ~ '[0-9]$'
    ORDER BY substring(number FROM '[0-9]+$')::numeric DESC
    LIMIT 1`;
  const [, prefix, digits] = /^(.*?)(\d+)$/.exec(last?.number ?? 'E00000')!;
  return prefix + String(BigInt(digits!) + 1n).padStart(digits!.length, '0');
}

async function assertNoReports(tx: Db, companyId: string, managerId: string, endDate: Day) {
  const reports = await tx.employee.findMany({
    where: {
      companyId,
      managers: {
        some: {
          managerId,
          supersededAt: null,
          OR: [{ effectiveTo: null }, { effectiveTo: { gt: toDate(endDate) } }],
        },
      },
    },
    orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }],
    select: { id: true, firstName: true, lastName: true },
  });
  if (reports.length === 0) return;
  const named = reports.map(({ id, firstName, lastName }) => ({
    path: `reports.${id}`,
    message: `${firstName} ${lastName}`,
  }));
  throw AppError.conflict(
    'has_reports',
    `These people need another manager from ${endDate} on: ${named.map((one) => one.message).join(', ')}`,
    named,
  );
}
