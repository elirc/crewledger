import type { SaveBenefitPlan } from '@crewledger/contracts';
import { toDate, type Day } from '@crewledger/dates';
import type { TestApp } from '../app';

/** As in example 6 of the payroll specification: half of 290.00, before the levy. */
export const HEALTH: SaveBenefitPlan = {
  code: 'HEALTH',
  name: 'Health cover',
  kind: 'health',
  preTax: true,
  monthlyPremiumMinor: 290_00,
  employerShareBps: 5_000,
  activeFrom: '2025-01-01',
  activeTo: null,
};
export const GYM: SaveBenefitPlan = {
  code: 'GYM',
  name: 'Gym',
  kind: 'gym',
  preTax: false,
  monthlyPremiumMinor: 32_50,
  employerShareBps: 0,
  activeFrom: '2025-01-01',
  activeTo: null,
};

/** Returns the ID of the plan. */
export async function addPlan(
  t: TestApp,
  companyId: string,
  { activeFrom, activeTo, ...plan }: SaveBenefitPlan,
): Promise<string> {
  const { id } = await t.prisma.benefitPlan.create({
    data: {
      ...plan,
      companyId,
      activeFrom: toDate(activeFrom),
      activeTo: activeTo === null ? null : toDate(activeTo),
    },
  });
  return id;
}

export const addWindow = (
  t: TestApp,
  companyId: string,
  opensOn: Day,
  closesOn: Day,
  startsOn: Day,
) =>
  t.prisma.enrolmentWindow.create({
    data: {
      companyId,
      opensOn: toDate(opensOn),
      closesOn: toDate(closesOn),
      startsOn: toDate(startsOn),
    },
  });

/** Puts someone in a plan without asking whether they could choose it. */
export const enrol = (
  t: TestApp,
  { companyId, id: employeeId }: { companyId: string; id: string },
  planId: string,
  from: Day,
) =>
  t.prisma.benefitEnrolment.create({
    data: { companyId, employeeId, planId, effectiveFrom: toDate(from) },
  });
