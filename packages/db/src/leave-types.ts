import type { Db } from '.';

const DAY = 8 * 60;

/** A place to start from. The company can change everything except whether it is paid. */
const STANDARD = [
  {
    code: 'annual',
    name: 'Annual leave',
    paid: true,
    policy: {
      minutesPerYear: 25 * DAY,
      accruesMonthly: true,
      carryOverLimitMinutes: 5 * DAY,
      allowsNegative: false,
    },
  },
  {
    code: 'sick',
    name: 'Sick leave',
    paid: true,
    // Someone who is ill for longer than expected is still ill.
    policy: {
      minutesPerYear: 10 * DAY,
      accruesMonthly: false,
      carryOverLimitMinutes: 0,
      allowsNegative: true,
    },
  },
  {
    code: 'unpaid',
    name: 'Unpaid leave',
    paid: false,
    policy: {
      minutesPerYear: 0,
      accruesMonthly: false,
      carryOverLimitMinutes: null,
      allowsNegative: true,
    },
  },
] as const;

/** Safe to repeat. Call it in a transaction, so that no type is left without a policy. */
export async function addStandardLeaveTypes(db: Db, companyId: string): Promise<void> {
  const added = await db.leaveType.createManyAndReturn({
    data: STANDARD.map(({ code, name, paid }) => ({ companyId, code, name, paid })),
    skipDuplicates: true,
  });
  await db.leavePolicy.createMany({
    data: added.map(({ id: typeId, code }) => ({
      companyId,
      typeId,
      ...STANDARD.find((type) => type.code === code)!.policy,
    })),
  });
}
