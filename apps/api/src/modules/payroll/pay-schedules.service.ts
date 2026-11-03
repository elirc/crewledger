import { Injectable } from '@nestjs/common';
import type {
  CreatePaySchedule,
  PayPeriodDetails,
  PayPeriodQuery,
  PayScheduleDetails,
  UpdatePaySchedule,
} from '@crewledger/contracts';
import { addDays, toDate, toDay, type Day } from '@crewledger/dates';
import { Prisma, type Db, type PaySchedule } from '@crewledger/db';
import { payDayOf, periodsFrom } from '@crewledger/payroll-calc';
import { AccessService } from '../../platform/access.service';
import type { UserActor } from '../../platform/actor';
import { PrismaService } from '../../platform/prisma.service';
import { AppError } from '../../platform/problem';
import { AuditService } from '../audit';

/** Enough for a whole year, also when it has 366 days. */
const DAYS_AHEAD = 366;

/** How often people are paid, and the periods that follow from it. */
@Injectable()
export class PaySchedulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  async list(actor: UserActor): Promise<PayScheduleDetails[]> {
    this.access.assertCompany(actor, 'payroll.read');
    const rows = await this.prisma.client.paySchedule.findMany({
      where: { companyId: actor.companyId },
      orderBy: { name: 'asc' },
    });
    return rows.map(details);
  }

  async create(actor: UserActor, input: CreatePaySchedule): Promise<PayScheduleDetails> {
    this.access.assertCompany(actor, 'pay_schedule.update');
    const { companyId, today } = actor;
    const { name, frequency, firstDay, payDayOffset } = input;
    assertWithinAYear(firstDay, today);
    return orNameTaken(() =>
      this.prisma.transaction(async (tx) => {
        const row = await tx.paySchedule.create({
          data: { companyId, name, frequency, firstDay: toDate(firstDay), payDayOffset },
        });
        await addPeriods(tx, row, today);
        const { id, ...rest } = details(row);
        await this.audit.record(tx, actor, 'pay_schedule.created', target(companyId, id), rest);
        return details(row);
      }),
    );
  }

  /**
   * The pay day of a period that has started stays, because it may be paid already or on its
   * way. Frequency and first day cannot change at all. Make a new schedule for that, and move
   * the people to it.
   */
  async update(
    actor: UserActor,
    id: string,
    { name, payDayOffset }: UpdatePaySchedule,
  ): Promise<PayScheduleDetails> {
    this.access.assertCompany(actor, 'pay_schedule.update');
    const { companyId, today } = actor;
    return orNameTaken(() =>
      this.prisma.transaction(async (tx) => {
        const before = await lockSchedule(tx, companyId, id);
        if (name === before.name && payDayOffset === before.payDayOffset) return details(before);
        const after = await tx.paySchedule.update({
          where: { companyId_id: { companyId, id } },
          data: { name, payDayOffset },
        });
        if (payDayOffset !== before.payDayOffset) await movePayDays(tx, after, today);
        await this.audit.record(tx, actor, 'pay_schedule.updated', target(companyId, id), {
          from: { name: before.name, payDayOffset: before.payDayOffset },
          to: { name, payDayOffset },
        });
        return details(after);
      }),
    );
  }

  /** Oldest first. */
  async periods(
    actor: UserActor,
    scheduleId: string,
    { from, to }: PayPeriodQuery,
  ): Promise<PayPeriodDetails[]> {
    this.access.assertCompany(actor, 'payroll.read');
    const { companyId } = actor;
    await findSchedule(this.prisma.client, companyId, scheduleId);
    const rows = await this.prisma.client.payPeriod.findMany({
      where: {
        companyId,
        scheduleId,
        startDate: { lt: toDate(to) },
        endDate: { gt: toDate(from) },
      },
      orderBy: { startDate: 'asc' },
    });
    return rows.map(({ id, startDate, endDate, payDate }) => ({
      id,
      startDate: toDay(startDate),
      endDate: toDay(endDate),
      payDate: toDay(payDate),
    }));
  }

  /** Adds the periods that are missing for a year from today, and returns how many. */
  async extend(companyId: string, id: string, today: Day): Promise<number> {
    return this.prisma.transaction(async (tx) =>
      addPeriods(tx, await lockSchedule(tx, companyId, id), today),
    );
  }
}

/** Does not check who is asking. */
export async function findSchedule(db: Db, companyId: string, id: string): Promise<PaySchedule> {
  const row = await db.paySchedule.findUnique({ where: { companyId_id: { companyId, id } } });
  if (!row) throw AppError.notFound('The pay schedule');
  return row;
}

/** Whoever adds periods or moves pay days takes this first, so that they do not mix. */
async function lockSchedule(tx: Db, companyId: string, id: string): Promise<PaySchedule> {
  await tx.$queryRaw`
    SELECT 1 FROM pay_schedules
    WHERE company_id = ${companyId}::uuid AND id = ${id}::uuid FOR NO KEY UPDATE`;
  return findSchedule(tx, companyId, id);
}

/** Goes on where the last period ended, so that there is never a day between two of them. */
async function addPeriods(tx: Db, schedule: PaySchedule, today: Day): Promise<number> {
  const { companyId, id: scheduleId, frequency, firstDay, payDayOffset } = schedule;
  const last = await tx.payPeriod.findFirst({
    where: { companyId, scheduleId },
    orderBy: { startDate: 'desc' },
  });
  const from = toDay(last?.endDate ?? firstDay);
  const missing = periodsFrom(from, addDays(today, DAYS_AHEAD), frequency, payDayOffset);
  await tx.payPeriod.createMany({
    data: missing.map((period) => ({
      companyId,
      scheduleId,
      startDate: toDate(period.from),
      endDate: toDate(period.to),
      payDate: toDate(period.payDay),
    })),
  });
  return missing.length;
}

async function movePayDays(tx: Db, schedule: PaySchedule, today: Day): Promise<void> {
  const { companyId, id: scheduleId, payDayOffset } = schedule;
  const notStarted = await tx.payPeriod.findMany({
    where: { companyId, scheduleId, startDate: { gt: toDate(today) } },
  });
  for (const { id, endDate } of notStarted) {
    await tx.payPeriod.update({
      where: { companyId_id: { companyId, id } },
      data: { payDate: toDate(payDayOf(toDay(endDate), payDayOffset)) },
    });
  }
}

/** Otherwise a typo in the year would make a thousand periods, or none. */
function assertWithinAYear(firstDay: Day, today: Day): void {
  if (firstDay >= addDays(today, -DAYS_AHEAD) && firstDay <= addDays(today, DAYS_AHEAD)) return;
  const message = 'Choose a day that is at most a year away';
  throw AppError.invalid('first_day_too_far', message, [{ path: 'firstDay', message }]);
}

const details = (row: PaySchedule): PayScheduleDetails => ({
  id: row.id,
  name: row.name,
  frequency: row.frequency,
  firstDay: toDay(row.firstDay),
  payDayOffset: row.payDayOffset,
});

const target = (companyId: string, id: string) => ({ type: 'pay_schedule', id, companyId });

async function orNameTaken<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const message = 'You already have a schedule with this name';
      throw AppError.conflict('pay_schedule_name_taken', message, [{ path: 'name', message }]);
    }
    throw error;
  }
}
