import { Injectable, Logger } from '@nestjs/common';
import { contains, intersect, toDate, toDay, todayIn, type Day } from '@crewledger/dates';
import { addStandardLeaveTypes, type Prisma } from '@crewledger/db';
import { Clock } from '../../platform/clock';
import { Scheduled } from '../../platform/events';
import { PrismaService } from '../../platform/prisma.service';
import {
  monthlyAccrual,
  monthOf,
  yearlyGrant,
  yearOf,
  type Hours,
  type Period,
} from './entitlement';

const EVERY_MS = 60 * 60_000;

const withLeave = {
  jobs: { where: { supersededAt: null } },
  leaveAccounts: { include: { type: { include: { policy: true } } }, orderBy: { id: 'asc' } },
} satisfies Prisma.EmployeeInclude;
type EmployeeWithLeave = Prisma.EmployeeGetPayload<{ include: typeof withLeave }>;

/** A company in which a month has ended. */
interface DueCompany {
  id: string;
  timeZone: string;
  /** The month that ended. Its `to` is the first day of the next one. */
  month: Period;
}

/**
 * Gives people their leave when a month is over in the time zone of their company. That is the
 * first moment when we know who was employed in it, for how many days and with which hours. It
 * includes people who left during the month, because they earned a part of it too.
 */
@Injectable()
export class AccrualJob {
  private readonly logger = new Logger(AccrualJob.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
  ) {}

  /**
   * Looks every hour, because midnight is not at the same time everywhere, and because a month
   * must not be lost when the worker was down on the first. Every step can be repeated: the
   * ledger has one entry for each account, kind and month.
   */
  @Scheduled('leave.accrue', EVERY_MS)
  async run(): Promise<void> {
    const now = this.clock.now();
    await this.addMissingTypes();
    for (;;) {
      const due = await this.dueCompanies(now);
      if (due.size === 0) return;
      await this.accrue(due, now);
      this.logger.log(`accrued a month of leave in ${due.size} companies`);
    }
  }

  /** For a company that `company.created` has not reached. Nobody in it would earn anything. */
  private async addMissingTypes(): Promise<void> {
    const companies = await this.prisma.client.company.findMany({
      where: { leaveTypes: { none: {} } },
      select: { id: true },
    });
    for (const { id } of companies) {
      await this.prisma.transaction((tx) => addStandardLeaveTypes(tx, id));
    }
  }

  private async accrue(due: Map<string, DueCompany>, now: Date): Promise<void> {
    for (const company of due.values()) await this.openAccounts(company);

    const db = this.prisma.client;
    const employees = await db.employee.findMany({
      where: { companyId: { in: [...due.keys()] } },
      include: withLeave,
      orderBy: { id: 'asc' },
    });

    await db.leaveEntry.createMany({
      data: employees.flatMap((employee) => earned(employee, due.get(employee.companyId)!, now)),
      skipDuplicates: true,
    });
    // The year that ends needs its last month, and must not contain anything of the next one.
    for (const company of due.values()) {
      if (company.month.to === yearOf(company.month.to).from) await this.closeYear(company, now);
    }
    await db.leaveEntry.createMany({
      data: employees.flatMap((employee) => ahead(employee, due.get(employee.companyId)!, now)),
      skipDuplicates: true,
    });

    await db.leaveAccrualRun.createMany({
      data: [...due.values()].map(({ id: companyId, month }) => ({
        companyId,
        month: toDate(month.from),
        finishedAt: now,
      })),
      skipDuplicates: true,
    });
  }

  /**
   * The companies that miss a month, each with the first one it misses. Also suspended ones:
   * nobody can sign in there, but the people still work. A new company starts with the month in
   * which it was opened.
   */
  private async dueCompanies(now: Date): Promise<Map<string, DueCompany>> {
    const companies = await this.prisma.client.company.findMany({
      select: {
        id: true,
        timeZone: true,
        createdAt: true,
        leaveAccrualRuns: { orderBy: { month: 'desc' }, take: 1 },
      },
    });
    const due = new Map<string, DueCompany>();
    for (const { id, timeZone, createdAt, leaveAccrualRuns } of companies) {
      const thisMonth = monthOf(todayIn(timeZone, now));
      const [last] = leaveAccrualRuns;
      const month = last
        ? monthOf(monthOf(toDay(last.month)).to)
        : monthOf(todayIn(timeZone, createdAt));
      if (month.to <= thisMonth.from) due.set(id, { id, timeZone, month });
    }
    return due;
  }

  private async openAccounts({ id, month }: DueCompany): Promise<void> {
    await this.prisma.client.$executeRaw`
      INSERT INTO leave_accounts (company_id, employee_id, type_id)
      SELECT e.company_id, e.id, p.type_id
      FROM employees e JOIN leave_policies p ON p.company_id = e.company_id
      WHERE e.company_id = ${id}::uuid AND p.minutes_per_year > 0
        AND e.start_date <= ${month.to}::date
        AND (e.end_date IS NULL OR e.end_date > ${month.from}::date)
      ON CONFLICT DO NOTHING`;
  }

  /**
   * Takes what is left of the old year and gives back what the policy lets people keep. Someone
   * who is below zero stays there, and someone who has left keeps everything.
   *
   * What counts is the balance at midnight with the last month added, also when this runs later.
   * Leave that was asked for before then has come out of the old year, whenever it is taken.
   */
  private async closeYear({ id, timeZone, month }: DueCompany, now: Date): Promise<void> {
    const newYear = month.to;
    await this.prisma.client.$executeRaw`
      WITH remaining AS (
        SELECT a.company_id, a.id AS account_id, p.carry_over_limit_minutes AS keeps,
          sum(l.minutes) AS minutes
        FROM leave_accounts a
        JOIN employees e ON e.company_id = a.company_id AND e.id = a.employee_id
        JOIN leave_policies p ON p.company_id = a.company_id AND p.type_id = a.type_id
        JOIN leave_ledger l ON l.company_id = a.company_id AND l.account_id = a.id
        WHERE a.company_id = ${id}::uuid AND p.carry_over_limit_minutes IS NOT NULL
          AND (e.end_date IS NULL OR e.end_date > ${newYear}::date)
          AND CASE
            WHEN l.month IS NULL
              THEN l.created_at < (${newYear}::date::timestamp AT TIME ZONE ${timeZone}::text)
            ELSE l.month < ${newYear}::date
          END
        GROUP BY a.company_id, a.id, p.carry_over_limit_minutes
        HAVING sum(l.minutes) > 0
      )
      INSERT INTO leave_ledger (company_id, account_id, kind, minutes, month, created_at)
      SELECT company_id, account_id, kind, change, ${newYear}::date, ${now}::timestamptz
      FROM remaining CROSS JOIN LATERAL (
        VALUES
          ('expiry'::leave_entry_kind, -minutes),
          ('carry_over'::leave_entry_kind, LEAST(minutes, keeps))
      ) AS entry (kind, change)
      WHERE change <> 0
      ORDER BY account_id, kind
      ON CONFLICT (account_id, kind, month) DO NOTHING`;
  }
}

/**
 * What belongs to the month that ended. For the types that come at once, it is the rest of the
 * year for who joined in it. Nobody else gets one here, because a type that was made a moment ago
 * must not give anything for a year that is over.
 */
function earned(
  employee: EmployeeWithLeave,
  { month }: DueCompany,
  now: Date,
): Prisma.LeaveEntryCreateManyInput[] {
  const hours = hoursOf(employee);
  const accruals = entries(employee, 'accrual', month, now, (policy) =>
    policy.accruesMonthly ? monthlyAccrual(policy.minutesPerYear, hours, month) : 0,
  );
  const joined = contains(month, toDay(employee.startDate));
  return joined ? [...accruals, ...grants(employee, month.from, now)] : accruals;
}

/** On the first day of a year, the whole of it. On any other first, for who starts that day. */
function ahead(
  employee: EmployeeWithLeave,
  { month }: DueCompany,
  now: Date,
): Prisma.LeaveEntryCreateManyInput[] {
  return contains(employment(employee), month.to) ? grants(employee, month.to, now) : [];
}

/** The year around a day, for the types that come at once. */
function grants(
  employee: EmployeeWithLeave,
  day: Day,
  now: Date,
): Prisma.LeaveEntryCreateManyInput[] {
  const year = yearOf(day);
  const hours = hoursOf(employee);
  return entries(employee, 'grant', year, now, (policy) =>
    policy.accruesMonthly ? 0 : yearlyGrant(policy.minutesPerYear, hours, year),
  );
}

function entries(
  { companyId, leaveAccounts }: EmployeeWithLeave,
  kind: 'accrual' | 'grant',
  { from }: Period,
  createdAt: Date,
  minutesFor: (policy: { minutesPerYear: number; accruesMonthly: boolean }) => number,
): Prisma.LeaveEntryCreateManyInput[] {
  return leaveAccounts.flatMap(({ id: accountId, type: { policy } }) => {
    const minutes = policy ? minutesFor(policy) : 0;
    return minutes > 0
      ? [{ companyId, accountId, kind, minutes, month: toDate(from), createdAt }]
      : [];
  });
}

const employment = ({ startDate, endDate }: EmployeeWithLeave) => ({
  from: toDay(startDate),
  to: endDate && toDay(endDate),
});

/** A job can be open although the employment has an end, so both count. */
function hoursOf(employee: EmployeeWithLeave): Hours[] {
  return employee.jobs.flatMap(({ effectiveFrom, effectiveTo, weeklyMinutes }) => {
    const job = { from: toDay(effectiveFrom), to: effectiveTo && toDay(effectiveTo) };
    const days = intersect(job, employment(employee));
    return days ? [{ ...days, weeklyMinutes }] : [];
  });
}
