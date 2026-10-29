import { toDate, toDay, type Day } from '@crewledger/dates';
import { addStandardLeaveTypes, type LeaveTypeCode } from '@crewledger/db';
import { Clock } from '../../src/platform/clock';
import type { TestApp } from '../app';

/** Sets the clock. Needs `jest.restoreAllMocks()` after each test. */
export const at = (t: TestApp, moment: string) =>
  jest.spyOn(t.app.get(Clock), 'now').mockReturnValue(new Date(moment));

/** The ID of a type that every company has. */
export async function typeId(t: TestApp, companyId: string, code: LeaveTypeCode): Promise<string> {
  const key = { companyId, code };
  return (await t.prisma.leaveType.findUniqueOrThrow({ where: { companyId_code: key } })).id;
}

export async function addTypes(t: TestApp, companyId: string): Promise<void> {
  await t.prisma.$transaction((tx) => addStandardLeaveTypes(tx, companyId));
}

/** Changes the hours of someone from a day on, or since always. */
export async function changeHours(
  t: TestApp,
  employeeId: string,
  weeklyMinutes: number,
  from?: Day,
): Promise<void> {
  const where = { employeeId, supersededAt: null };
  if (!from) {
    await t.prisma.jobAssignment.updateMany({ where, data: { weeklyMinutes } });
    return;
  }
  const { companyId, departmentId, positionId } = await t.prisma.jobAssignment.findFirstOrThrow({
    where,
  });
  const effectiveFrom = toDate(from);
  await t.prisma.jobAssignment.updateMany({ where, data: { effectiveTo: effectiveFrom } });
  await t.prisma.jobAssignment.create({
    data: { companyId, employeeId, departmentId, positionId, weeklyMinutes, effectiveFrom },
  });
}

/** Everything in someone's ledger, such as "annual accrual 1000 for 2026-10-01", sorted. */
export async function ledgerOf(t: TestApp, employeeId: string): Promise<string[]> {
  const entries = await t.prisma.leaveEntry.findMany({
    where: { account: { employeeId } },
    include: { account: { include: { type: true } } },
  });
  return entries
    .map(({ kind, minutes, month, account: { type } }) =>
      [type.code ?? type.name, kind, minutes, ...(month ? ['for', toDay(month)] : [])].join(' '),
    )
    .sort();
}
