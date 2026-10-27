import { addStandardLeaveTypes, type LeaveTypeCode } from '@crewledger/db';
import type { TestApp } from '../app';

/** The ID of a type that every company has. */
export async function typeId(t: TestApp, companyId: string, code: LeaveTypeCode): Promise<string> {
  const key = { companyId, code };
  return (await t.prisma.leaveType.findUniqueOrThrow({ where: { companyId_code: key } })).id;
}

export async function addTypes(t: TestApp, companyId: string): Promise<void> {
  await t.prisma.$transaction((tx) => addStandardLeaveTypes(tx, companyId));
}
