import { addDays, toDate, toDay, type Day } from '@crewledger/dates';
import { periodsFrom } from '@crewledger/payroll-calc';
import type { PrismaClient } from '../src';

/** Everyone is paid by the month, since the start of this year. */
export async function seedPayroll(prisma: PrismaClient, companyId: string, enteredBy: string) {
  const today = toDay(new Date());
  const firstDay: Day = `${today.slice(0, 4)}-01-01`;
  const payDayOffset = 0;
  const { id: scheduleId } = await prisma.paySchedule.create({
    data: {
      companyId,
      name: 'Monthly',
      frequency: 'monthly',
      firstDay: toDate(firstDay),
      payDayOffset,
    },
  });
  // As far ahead as the job, which goes on from here.
  await prisma.payPeriod.createMany({
    data: periodsFrom(firstDay, addDays(today, 366), 'monthly', payDayOffset).map((period) => ({
      companyId,
      scheduleId,
      startDate: toDate(period.from),
      endDate: toDate(period.to),
      payDate: toDate(period.payDay),
    })),
  });

  const employees = await prisma.employee.findMany({ where: { companyId } });
  await prisma.payScheduleAssignment.createMany({
    data: employees.map(({ id }) => ({
      companyId,
      employeeId: id,
      scheduleId,
      effectiveFrom: toDate(firstDay),
      recordedBy: enteredBy,
    })),
  });
}
