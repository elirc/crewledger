import { addDays, toDate, toDay, type Day } from '@crewledger/dates';
import { periodsFrom } from '@crewledger/payroll-calc';
import type { LevyCategory, PrismaClient } from '../src';

/** Everyone is paid by the month since the start of this year, and has a bank account. */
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

  // Everybody else has the standard ones.
  const chosen: Record<string, { levyCategory: LevyCategory; pensionRateBps?: number }> = {
    'Petra Vance': { levyCategory: 'B' },
    'Luis Amado': { levyCategory: 'A', pensionRateBps: 800 },
    'Nina Farrow': { levyCategory: 'C', pensionRateBps: 300 },
  };
  await prisma.payDetails.createMany({
    data: employees.flatMap(({ id, firstName, lastName }) => {
      const details = chosen[`${firstName} ${lastName}`];
      const effectiveFrom = toDate(firstDay);
      return details
        ? [{ companyId, employeeId: id, ...details, effectiveFrom, recordedBy: enteredBy }]
        : [];
    }),
  });
  await prisma.bankAccount.createMany({
    data: employees.map(({ id, firstName, lastName }, index) => ({
      companyId,
      employeeId: id,
      holder: `${firstName} ${lastName}`,
      number: `TEST-${String(index + 1).padStart(8, '0')}`,
      recordedAt: new Date(),
      recordedBy: enteredBy,
    })),
  });
}
