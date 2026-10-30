import { toDate } from '@crewledger/dates';
import { addStandardLeaveTypes, type LeaveTypeCode, type PrismaClient } from '../src';

const ANNUAL_MINUTES = 60 * 60;
const SICK_MINUTES = 80 * 60;

/** What people had before the company moved to Crewledger. The monthly job adds the rest. */
export async function seedLeave(prisma: PrismaClient, companyId: string, enteredBy: string) {
  await addStandardLeaveTypes(prisma, companyId);
  const employees = await prisma.employee.findMany({ where: { companyId } });
  const openAccounts = async (code: LeaveTypeCode) => {
    const type = await prisma.leaveType.findUniqueOrThrow({
      where: { companyId_code: { companyId, code } },
    });
    return prisma.leaveAccount.createManyAndReturn({
      data: employees.map(({ id }) => ({ companyId, employeeId: id, typeId: type.id })),
    });
  };

  const annual = await openAccounts('annual');
  await prisma.leaveEntry.createMany({
    data: annual.map(({ id: accountId }) => ({
      companyId,
      accountId,
      kind: 'adjustment' as const,
      minutes: ANNUAL_MINUTES,
      reason: 'Opening balance',
      createdBy: enteredBy,
    })),
  });
  // The entry that the job makes for this year, so that it does not add a second one.
  const sick = await openAccounts('sick');
  const month = toDate(`${new Date().getUTCFullYear()}-01-01`);
  await prisma.leaveEntry.createMany({
    data: sick.map(({ id: accountId }) => ({
      companyId,
      accountId,
      kind: 'grant' as const,
      minutes: SICK_MINUTES,
      month,
    })),
  });
}
