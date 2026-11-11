import { toDate, toDay, type Day } from '@crewledger/dates';
import type { PrismaClient } from '../src';

/** Someone's own share is 145.00 a month for health and 32.50 for the gym, as in example 6. */
const plans = [
  {
    code: 'HEALTH',
    name: 'Health cover',
    kind: 'health',
    preTax: true,
    monthlyPremiumMinor: 290_00,
    employerShareBps: 5_000,
  },
  {
    code: 'LIFE',
    name: 'Life cover',
    kind: 'life',
    preTax: false,
    monthlyPremiumMinor: 80_00,
    employerShareBps: 2_500,
  },
  {
    code: 'GYM',
    name: 'Gym',
    kind: 'gym',
    preTax: false,
    monthlyPremiumMinor: 32_50,
    employerShareBps: 0,
  },
] as const;

type PlanCode = (typeof plans)[number]['code'];

/** Plans that some people are in, and a window that is open now, so that you can try it out. */
export async function seedBenefits(
  prisma: PrismaClient,
  companyId: string,
  chosen: { employeeId: string; codes: PlanCode[] }[],
) {
  const [year, month] = toDay(new Date()).split('-').map(Number) as [number, number];
  const firstOf = (offset: number): Day => toDay(new Date(Date.UTC(year, month - 1 + offset, 1)));
  const start = toDate(`${year}-01-01`);

  const rows = await prisma.benefitPlan.createManyAndReturn({
    data: plans.map((plan) => ({ ...plan, companyId, activeFrom: start })),
  });
  const planIds = new Map(rows.map(({ id, code }) => [code, id]));
  await prisma.benefitEnrolment.createMany({
    data: chosen.flatMap(({ employeeId, codes }) =>
      codes.map((code) => ({
        companyId,
        employeeId,
        planId: planIds.get(code)!,
        effectiveFrom: start,
      })),
    ),
  });
  await prisma.enrolmentWindow.create({
    data: {
      companyId,
      opensOn: toDate(firstOf(0)),
      closesOn: toDate(firstOf(1)),
      startsOn: toDate(firstOf(1)),
    },
  });
}
