import type { TimeEntry, TimesheetDetails } from '@crewledger/contracts';
import { Clock } from '../../src/platform/clock';
import type { TestApp } from '../app';
import { decide, stepFor, type Person } from '../approvals/fernhill';

/** Sets the clock. Needs `jest.restoreAllMocks()` after each test. */
export const at = (t: TestApp, moment: string) =>
  jest.spyOn(t.app.get(Clock), 'now').mockReturnValue(new Date(moment));

export const urlOf = (person: Pick<Person, 'employee'>, day: string) =>
  `/api/app/timesheets/${person.employee.id}/${day}`;

export const work = (day: string, minutes = 480, rest: Partial<TimeEntry> = {}): TimeEntry => ({
  day,
  minutes,
  kind: 'work',
  note: null,
  ...rest,
});

export async function save(person: Person, day: string, entries: TimeEntry[]) {
  const res = await person.client.put(urlOf(person, day)).send({ entries }).expect(200);
  return res.body as TimesheetDetails;
}

export async function submit(person: Person, day: string) {
  const res = await person.client.post(`${urlOf(person, day)}/submit`).expect(200);
  return res.body as TimesheetDetails;
}

export async function recall(person: Person, day: string) {
  const res = await person.client.post(`${urlOf(person, day)}/recall`).expect(200);
  return res.body as TimesheetDetails;
}

export async function weekOf(person: Person, day: string) {
  const res = await person.client.get(urlOf(person, day)).expect(200);
  return res.body as TimesheetDetails;
}

/** Decides the only step that waits for someone, and lets the time module hear of it. */
export async function answer(t: TestApp, approver: Person, decision: 'approve' | 'reject') {
  const comment = decision === 'reject' ? 'Tuesday is missing' : '';
  await decide(approver, await stepFor(approver), { decision, comment }).expect(204);
  await t.flushOutbox();
}
