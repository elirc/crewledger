import type { Day } from '@crewledger/dates';
import type { AssignedRole } from '@crewledger/db';
import { Clock } from '../../src/platform/clock';
import type { TestApp } from '../app';

/** Sets the company's day. Needs `jest.restoreAllMocks()` after each test. */
export const itIs = (t: TestApp, day: Day) =>
  jest.spyOn(t.app.get(Clock), 'now').mockReturnValue(new Date(`${day}T15:00:00Z`));

/** Someone who works in the company and has these roles as well. */
export const signIn = async (t: TestApp, companyId: string, ...roles: AssignedRole[]) =>
  t.as(await t.make.user(companyId, { employee: await t.make.employee(companyId), roles }));

export type Client = Awaited<ReturnType<typeof signIn>>;

/** A schedule by the month from 1 October 2026, paid on the last day unless you say otherwise. */
export async function addSchedule(payroll: Client, change: object = {}): Promise<string> {
  const input = { name: 'Monthly', frequency: 'monthly', firstDay: '2026-10-01', payDayOffset: 0 };
  const res = await payroll
    .post('/api/app/pay-schedules')
    .send({ ...input, ...change })
    .expect(201);
  return res.body.id as string;
}
