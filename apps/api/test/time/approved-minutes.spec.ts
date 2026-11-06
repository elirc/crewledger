import { eachDay, toDate, type Day } from '@crewledger/dates';
import type { TimeEntry, TimesheetStatus } from '@crewledger/contracts';
import { TimeService, type DayMinutes } from '../../src/modules/time';
import { startApp, type TestApp } from '../app';
import { fernhill, type Fernhill, type Person } from '../approvals/fernhill';
import { answer, approved, at, save, submit, work } from './helpers';

/** Day, regular, overtime and rest-day minutes. */
const inShort = (days: DayMinutes[]) =>
  days.map((one) => [one.day, one.regularMinutes, one.overtimeMinutes, one.restDayMinutes]);

describe('approved minutes for payroll', () => {
  let t: TestApp;
  let f: Fernhill;

  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(() => t.stop());
  beforeEach(async () => {
    await t.reset();
    f = await fernhill(t);
  });
  afterEach(() => jest.restoreAllMocks());

  const minutesOf = async (person: Person, from: Day, to: Day) => {
    const { id } = person.employee;
    const all = await t.app.get(TimeService).approvedMinutes(f.companyId, [id], from, to);
    return inShort(all.get(id)!);
  };

  const store = async (
    person: Person,
    from: Day,
    to: Day,
    entries: TimeEntry[],
    status: TimesheetStatus = 'approved',
  ) => {
    const { id: employeeId, companyId } = person.employee;
    const { id } = await t.prisma.timesheet.create({
      data: {
        companyId,
        employeeId,
        weekStart: toDate(from),
        weekEnd: toDate(to),
        entries: { create: entries.map((entry) => ({ ...entry, day: toDate(entry.day) })) },
      },
    });
    if (status === 'draft') return;
    const decided = { ...(await approved(t.prisma, person, id)), status };
    const data = status === 'submitted' ? { ...decided, decidedAt: null } : decided;
    await t.prisma.timesheet.update({ where: { id }, data });
  };
  const eightHours = (from: Day, to: Day) => eachDay(from, to).map((day) => work(day));

  it('add up to the fourth example of the payroll specification', async () => {
    // 80 hours, 5 hours 45 minutes of overtime and 4 hours on a rest day, from 5 to 18 October.
    await store(f.petra, '2026-10-05', '2026-10-12', [
      ...eightHours('2026-10-05', '2026-10-08'),
      work('2026-10-08', 600),
      work('2026-10-09', 525),
      work('2026-10-10', 240, { kind: 'rest_day' }),
    ]);
    await store(f.petra, '2026-10-12', '2026-10-19', [
      ...eightHours('2026-10-12', '2026-10-16'),
      work('2026-10-16', 660),
    ]);
    const days = await minutesOf(f.petra, '2026-10-05', '2026-10-19');
    expect(days).toEqual([
      ['2026-10-05', 480, 0, 0],
      ['2026-10-06', 480, 0, 0],
      ['2026-10-07', 480, 0, 0],
      ['2026-10-08', 600, 0, 0],
      // 2,040 minutes until Thursday, so 360 are left.
      ['2026-10-09', 360, 165, 0],
      ['2026-10-10', 0, 0, 240],
      ['2026-10-12', 480, 0, 0],
      ['2026-10-13', 480, 0, 0],
      ['2026-10-14', 480, 0, 0],
      ['2026-10-15', 480, 0, 0],
      ['2026-10-16', 480, 180, 0],
    ]);
    const sum = (column: number) => days.reduce((total, day) => total + (day[column] as number), 0);
    expect([sum(1), sum(2), sum(3)]).toEqual([80 * 60, 5 * 60 + 45, 4 * 60]);
  });

  it('count a week that crosses two periods as one, and give each day to its own', async () => {
    // Sunday is 1 November.
    await store(f.petra, '2026-10-26', '2026-11-02', [
      ...eightHours('2026-10-26', '2026-10-31'),
      work('2026-10-31', 120),
      work('2026-11-01', 60),
    ]);
    const october = await minutesOf(f.petra, '2026-10-01', '2026-11-01');
    expect(october.slice(-2)).toEqual([
      ['2026-10-30', 480, 0, 0],
      ['2026-10-31', 0, 120, 0],
    ]);
    // November knows nothing of the 40 hours before it, except through the week.
    expect(await minutesOf(f.petra, '2026-11-01', '2026-12-01')).toEqual([
      ['2026-11-01', 0, 60, 0],
    ]);
    expect(await minutesOf(f.petra, '2026-10-31', '2026-11-01')).toEqual([
      ['2026-10-31', 0, 120, 0],
    ]);
  });

  it('leave out weeks that are not approved, and the periods around them', async () => {
    const monday = (day: Day) => [work(day, 60)];
    await store(f.petra, '2026-10-05', '2026-10-12', monday('2026-10-05'), 'draft');
    await store(f.petra, '2026-10-12', '2026-10-19', monday('2026-10-12'), 'rejected');
    await store(f.petra, '2026-09-28', '2026-10-05', monday('2026-10-01'), 'submitted');
    await store(f.petra, '2026-10-19', '2026-10-26', monday('2026-10-19'));
    await store(f.petra, '2026-10-26', '2026-11-02', monday('2026-10-26'));
    const kept = [['2026-10-19', 60, 0, 0]];
    expect(await minutesOf(f.petra, '2026-10-01', '2026-10-26')).toEqual(kept);
    expect(await minutesOf(f.petra, '2026-10-19', '2026-10-20')).toEqual(kept);
    expect(await minutesOf(f.petra, '2026-10-20', '2026-10-26')).toEqual([]);
  });

  it('are for the people and the company that were asked for', async () => {
    const other = await fernhill(t);
    const week = ['2026-10-19', '2026-10-26'] as const;
    await store(f.petra, ...week, [work('2026-10-20', 60)]);
    await store(f.hana, ...week, [work('2026-10-19', 30), work('2026-10-21', 45)]);
    await store(f.owen, ...week, [work('2026-10-19', 15)]);
    await store(other.petra, ...week, [work('2026-10-19', 5)]);

    const ids = [f.petra, f.hana, f.marta, other.petra].map(({ employee }) => employee.id);
    const time = t.app.get(TimeService);
    const all = await time.approvedMinutes(f.companyId, ids, '2026-10-01', '2026-11-01');
    expect([...all].map(([id, days]) => [id, inShort(days)])).toEqual([
      [ids[0], [['2026-10-20', 60, 0, 0]]],
      [
        ids[1],
        [
          ['2026-10-19', 30, 0, 0],
          ['2026-10-21', 45, 0, 0],
        ],
      ],
      [ids[2], []],
      [ids[3], []],
    ]);
    expect((await time.approvedMinutes(f.companyId, [], '2026-10-01', '2026-11-01')).size).toBe(0);
  });

  it('follow the rules that held when the week started', async () => {
    await t.prisma.overtimePolicy.create({
      data: {
        companyId: f.companyId,
        // A Wednesday, so the week around it still has the 40 hours that everybody starts with.
        effectiveFrom: toDate('2026-10-14'),
        weeklyThresholdMinutes: 2_250,
        dailyMinimumMinutes: 0,
        restDays: [7],
      },
    });
    await t.prisma.overtimePolicy.create({
      data: {
        companyId: f.companyId,
        effectiveFrom: toDate('2026-10-26'),
        weeklyThresholdMinutes: 2_250,
        dailyMinimumMinutes: 151,
        restDays: [7],
      },
    });
    for (const [from, to] of [
      ['2026-10-12', '2026-10-19'],
      ['2026-10-19', '2026-10-26'],
      ['2026-10-26', '2026-11-02'],
    ] as const) {
      await store(f.petra, from, to, eightHours(from, to).slice(0, 5));
    }
    const fridays = (await minutesOf(f.petra, '2026-10-01', '2026-11-01')).filter(([day]) =>
      ['2026-10-16', '2026-10-23', '2026-10-30'].includes(day as string),
    );
    expect(fridays).toEqual([
      ['2026-10-16', 480, 0, 0],
      ['2026-10-23', 330, 150, 0],
      ['2026-10-30', 480, 0, 0],
    ]);
  });

  it('count a week that was cut short on its own', async () => {
    // Weeks from Monday on, and then from Wednesday on. 45 hours from Monday to Friday, but
    // Monday and Tuesday are a week of their own.
    await store(f.petra, '2026-11-02', '2026-11-04', [
      work('2026-11-02', 540),
      work('2026-11-03', 540),
    ]);
    await store(f.petra, '2026-11-04', '2026-11-11', [
      work('2026-11-04', 540),
      work('2026-11-05', 540),
      work('2026-11-06', 540),
      work('2026-11-09', 540),
      work('2026-11-10', 540),
    ]);
    const days = await minutesOf(f.petra, '2026-11-01', '2026-12-01');
    expect(days.filter(([, , overtime]) => overtime !== 0)).toEqual([['2026-11-10', 240, 300, 0]]);
  });

  it('leave out days on which someone is not employed', async () => {
    await store(f.petra, '2026-10-19', '2026-10-26', eightHours('2026-10-19', '2026-10-25'));
    const days = async () =>
      (await minutesOf(f.petra, '2026-10-01', '2026-11-01')).map(([day]) => day as string);
    expect(await days()).toHaveLength(6);
    // HR corrects her first day to Tuesday, and hears too late that her last one was Wednesday.
    await t.prisma.employee.update({
      where: { id: f.petra.employee.id },
      data: { startDate: toDate('2026-10-20'), endDate: toDate('2026-10-22') },
    });
    expect(await days()).toEqual(['2026-10-20', '2026-10-21']);
  });

  it('are there as soon as the manager has approved the week', async () => {
    at(t, '2026-11-01T15:00:00Z');
    await save(f.petra, '2026-10-26', [
      ...eightHours('2026-10-26', '2026-10-30'),
      work('2026-10-30', 510),
      work('2026-10-31', 90, { kind: 'rest_day' }),
    ]);
    await submit(f.petra, '2026-10-26');
    expect(await minutesOf(f.petra, '2026-10-01', '2026-11-01')).toEqual([]);
    await answer(t, f.hana, 'approve');
    expect((await minutesOf(f.petra, '2026-10-01', '2026-11-01')).slice(-2)).toEqual([
      ['2026-10-30', 480, 30, 0],
      ['2026-10-31', 0, 0, 90],
    ]);
  });
});
