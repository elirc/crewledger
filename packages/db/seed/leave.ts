import { addStandardLeaveTypes, type PrismaClient } from '../src';

/** What people had before the company moved to Crewledger. The monthly job adds the rest. */
const OPENING_MINUTES = { annual: 60 * 60, sick: 80 * 60 };

export async function seedLeave(prisma: PrismaClient, companyId: string, enteredBy: string) {
  await addStandardLeaveTypes(prisma, companyId);
  const employees = await prisma.employee.findMany({ where: { companyId } });
  for (const [code, minutes] of Object.entries(OPENING_MINUTES)) {
    const type = await prisma.leaveType.findUniqueOrThrow({
      where: { companyId_code: { companyId, code: code as keyof typeof OPENING_MINUTES } },
    });
    const accounts = await prisma.leaveAccount.createManyAndReturn({
      data: employees.map(({ id }) => ({ companyId, employeeId: id, typeId: type.id })),
    });
    await prisma.leaveEntry.createMany({
      data: accounts.map(({ id: accountId }) => ({
        companyId,
        accountId,
        kind: 'adjustment' as const,
        minutes,
        reason: 'Opening balance',
        createdBy: enteredBy,
      })),
    });
  }
}
