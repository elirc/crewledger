import { toDate } from '@crewledger/dates';
import type { CompanyStatus } from '@crewledger/db';
import { EventRegistry } from '../../src/platform/events';
import { startApp, type TestApp } from '../app';
import { addTypes, at, changeHours, ledgerOf, typeId } from './helpers';

describe('leave accrual', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(() => t.stop());
  beforeEach(() => t.reset());
  afterEach(() => jest.restoreAllMocks());

  const run = () => t.app.get(EventRegistry).scan().scheduled.get('leave.accrue')!.run();
  const open = async (
    timeZone = 'Etc/UTC',
    options: { opened?: string; status?: CompanyStatus } = {},
  ) => {
    const { opened = '2026-10-05', status } = options;
    const { id } = await t.make.company({ timeZone, status, createdAt: toDate(opened) });
    await addTypes(t, id);
    return id;
  };
  /** As if this month and everything before it was done. */
  const doneUntil = (companyId: string, month: string) =>
    t.prisma.leaveAccrualRun.create({
      data: { companyId, month: toDate(month), finishedAt: new Date() },
    });

  it('comes once, when the month is over where the company is', async () => {
    const oslo = await t.make.employee(await open('Europe/Oslo'));
    const chicago = await t.make.employee(await open('America/Chicago'));
    const october = ['annual accrual 1000 for 2026-10-01', 'sick grant 4800 for 2026-01-01'];

    at(t, '2026-10-31T23:30:00Z');
    await run();
    expect(await ledgerOf(t, oslo.id)).toEqual(october);
    expect(await ledgerOf(t, chicago.id)).toEqual([]);

    at(t, '2026-11-01T04:59:00Z');
    await run();
    expect(await ledgerOf(t, chicago.id)).toEqual([]);

    at(t, '2026-11-01T05:00:00Z');
    await Promise.all([run(), run()]);
    await run();
    expect(await ledgerOf(t, chicago.id)).toEqual(october);
    expect(await ledgerOf(t, oslo.id)).toEqual(october);
  });

  it('goes with the hours and with the days that someone was employed', async () => {
    const companyId = await open();
    const halfTime = await t.make.employee(companyId);
    await changeHours(t, halfTime.id, 1_200);
    const fewerHours = await t.make.employee(companyId);
    await changeHours(t, fewerHours.id, 1_200, '2026-10-15');
    const joined = await t.make.employee(companyId, { startDate: '2026-10-19' });
    const left = await t.make.employee(companyId, { endDate: '2026-10-19' });
    const wasHereBriefly = await t.make.employee(companyId, {
      startDate: '2026-10-05',
      endDate: '2026-10-17',
    });
    const startsToday = await t.make.employee(companyId, { startDate: '2026-11-01' });
    const goneBefore = await t.make.employee(companyId, { endDate: '2026-10-01' });

    at(t, '2026-11-01T00:10:00Z');
    await run();

    // October has 22 working days, 10 of them before the 15th and 10 from the 19th on. The year
    // has 261: 205 before 15 October, 54 from 19 October on, and 44 from 1 November on.
    expect(await ledgerOf(t, halfTime.id)).toEqual([
      'annual accrual 500 for 2026-10-01',
      'sick grant 2400 for 2026-01-01',
    ]);
    expect(await ledgerOf(t, fewerHours.id)).toEqual([
      'annual accrual 727 for 2026-10-01', // (1,000 × 10 + 500 × 12) ÷ 22
      'sick grant 4285 for 2026-01-01', // (4,800 × 205 + 2,400 × 56) ÷ 261
    ]);
    expect(await ledgerOf(t, joined.id)).toEqual([
      'annual accrual 455 for 2026-10-01', // 1,000 × 10 ÷ 22
      'sick grant 993 for 2026-01-01', // 4,800 × 54 ÷ 261
    ]);
    expect(await ledgerOf(t, left.id)).toEqual(['annual accrual 545 for 2026-10-01']); // 1,000 × 12 ÷ 22
    expect(await ledgerOf(t, wasHereBriefly.id)).toEqual([
      'annual accrual 455 for 2026-10-01', // 1,000 × 10 ÷ 22
      'sick grant 184 for 2026-01-01', // 4,800 × 10 ÷ 261
    ]);
    expect(await ledgerOf(t, startsToday.id)).toEqual(['sick grant 809 for 2026-01-01']);
    expect(await ledgerOf(t, goneBefore.id)).toEqual([]);
  });

  it('ignores a job that was corrected', async () => {
    const employee = await t.make.employee(await open());
    await t.prisma.jobAssignment.updateMany({ data: { supersededAt: new Date() } });
    await t.prisma.jobAssignment.create({
      data: {
        ...(await t.prisma.jobAssignment.findFirstOrThrow({
          select: {
            companyId: true,
            employeeId: true,
            departmentId: true,
            positionId: true,
            effectiveFrom: true,
          },
        })),
        weeklyMinutes: 1_440,
      },
    });
    at(t, '2026-11-01T00:10:00Z');
    await run();
    expect(await ledgerOf(t, employee.id)).toEqual([
      'annual accrual 600 for 2026-10-01',
      'sick grant 2880 for 2026-01-01',
    ]);
  });

  it('catches up on every month that was missed, with the new year in its place', async () => {
    const employee = await t.make.employee(await open());
    at(t, '2027-02-03T12:00:00Z');
    await run();
    expect(await ledgerOf(t, employee.id)).toEqual([
      'annual accrual 1000 for 2026-10-01',
      'annual accrual 1000 for 2026-11-01',
      'annual accrual 1000 for 2026-12-01',
      'annual accrual 1000 for 2027-01-01',
      'annual carry_over 2400 for 2027-01-01',
      'annual expiry -3000 for 2027-01-01',
      'sick expiry -4800 for 2027-01-01',
      'sick grant 4800 for 2026-01-01',
      'sick grant 4800 for 2027-01-01',
    ]);
  });

  it('starts with the month in which a company was opened', async () => {
    const employee = await t.make.employee(await open('Etc/UTC', { opened: '2026-11-03' }));
    at(t, '2026-11-04T12:00:00Z');
    await run();
    expect(await ledgerOf(t, employee.id)).toEqual([]);
    at(t, '2026-12-01T00:10:00Z');
    await run();
    expect(await ledgerOf(t, employee.id)).toEqual([
      'annual accrual 1000 for 2026-11-01',
      'sick grant 4800 for 2026-01-01',
    ]);
  });

  it('starts there also when nothing ran for a while', async () => {
    const employee = await t.make.employee(await open('Etc/UTC', { opened: '2026-10-10' }));
    at(t, '2026-12-05T12:00:00Z');
    await run();
    expect(await ledgerOf(t, employee.id)).toEqual([
      'annual accrual 1000 for 2026-10-01',
      'annual accrual 1000 for 2026-11-01',
      'sick grant 4800 for 2026-01-01',
    ]);
  });

  it('gives a company its types when the event has not come yet', async () => {
    const { id } = await t.make.company({ createdAt: new Date('2026-10-31T23:59:00Z') });
    const employee = await t.make.employee(id);
    at(t, '2026-11-01T00:10:00Z');
    await run();
    expect(await ledgerOf(t, employee.id)).toContain('annual accrual 1000 for 2026-10-01');
    await addTypes(t, id);
    expect(await t.prisma.leaveType.count()).toBe(3);
  });

  it('goes on while a company is suspended', async () => {
    const employee = await t.make.employee(await open('Etc/UTC', { status: 'suspended' }));
    at(t, '2026-11-01T00:10:00Z');
    await run();
    expect(await ledgerOf(t, employee.id)).toHaveLength(2);
  });

  describe('at the end of a year', () => {
    // Midnight in Oslo is 23:00 UTC.
    const BEFORE = new Date('2026-12-31T22:59:00Z');
    const AFTER = new Date('2026-12-31T23:01:00Z');
    let companyId: string;
    let authorId: string;

    beforeEach(async () => {
      companyId = await open('Europe/Oslo');
      await doneUntil(companyId, '2026-11-01');
      authorId = (await t.make.user(companyId)).id;
      at(t, '2027-01-01T03:00:00Z');
    });

    /** Someone with minutes entered by hand, and after the run with 1,000 for December. */
    const personWith = async (
      minutes: number,
      { type, endDate }: { type?: string; endDate?: string } = {},
    ) => {
      const { id: employeeId } = await t.make.employee(companyId, { endDate });
      await enter(employeeId, minutes, { type });
      return employeeId;
    };
    /** A type that gives its minutes on the first day of a year. */
    const addType = async (
      name: string,
      policy: { minutesPerYear: number; carryOverLimitMinutes: number | null },
    ) => {
      const { id } = await t.prisma.leaveType.create({ data: { companyId, name, paid: true } });
      await t.prisma.leavePolicy.create({
        data: { companyId, typeId: id, accruesMonthly: false, allowsNegative: false, ...policy },
      });
      return id;
    };
    const enter = async (
      employeeId: string,
      minutes: number,
      { type, when = BEFORE }: { type?: string; when?: Date } = {},
    ) => {
      const key = { companyId, employeeId, typeId: type ?? (await typeId(t, companyId, 'annual')) };
      const { id: accountId } = await t.prisma.leaveAccount.upsert({
        where: { companyId_employeeId_typeId: key },
        create: key,
        update: {},
      });
      await t.prisma.leaveEntry.create({
        data: {
          companyId,
          accountId,
          kind: 'adjustment',
          minutes,
          reason: 'Test',
          createdBy: authorId,
          createdAt: when,
        },
      });
    };
    const annual = async (employeeId: string) =>
      (await ledgerOf(t, employeeId)).filter((entry) => entry.startsWith('annual'));

    it('keeps five days of annual leave, with December and without what came later', async () => {
      const employeeId = await personWith(2_000);
      await enter(employeeId, 480, { when: AFTER });
      await Promise.all([run(), run()]);
      await run();
      expect(await annual(employeeId)).toEqual([
        'annual accrual 1000 for 2026-12-01',
        'annual adjustment 2000',
        'annual adjustment 480',
        'annual carry_over 2400 for 2027-01-01',
        'annual expiry -3000 for 2027-01-01',
      ]);
    });

    it('keeps all of a balance below the limit', async () => {
      const employeeId = await personWith(500);
      await run();
      expect(await annual(employeeId)).toEqual([
        'annual accrual 1000 for 2026-12-01',
        'annual adjustment 500',
        'annual carry_over 1500 for 2027-01-01',
        'annual expiry -1500 for 2027-01-01',
      ]);
    });

    it('does not forgive a debt', async () => {
      const employeeId = await personWith(-1_500);
      await run();
      expect(await annual(employeeId)).toEqual([
        'annual accrual 1000 for 2026-12-01',
        'annual adjustment -1500',
      ]);
    });

    it('takes nothing from someone whose last day was in the old year', async () => {
      const lastDay = await personWith(2_000, { endDate: '2027-01-01' });
      const oneDayMore = await personWith(2_000, { endDate: '2027-01-02' });
      await run();
      const earned = ['annual accrual 1000 for 2026-12-01', 'annual adjustment 2000'];
      expect(await annual(lastDay)).toEqual(earned);
      expect(await annual(oneDayMore)).toEqual([
        ...earned,
        'annual carry_over 2400 for 2027-01-01',
        'annual expiry -3000 for 2027-01-01',
      ]);
    });

    it('gives someone who joined in December the rest of the old year first', async () => {
      await addType('Study', { minutesPerYear: 12_000, carryOverLimitMinutes: 2_400 });
      const { id } = await t.make.employee(companyId, { startDate: '2026-12-07' });
      await run();
      const study = (await ledgerOf(t, id)).filter((entry) => entry.startsWith('Study'));
      expect(study).toEqual([
        'Study carry_over 874 for 2027-01-01',
        'Study expiry -874 for 2027-01-01',
        'Study grant 12000 for 2027-01-01',
        'Study grant 874 for 2026-01-01', // 12,000 × 19 ÷ 261
      ]);
    });

    it('gives nothing for the old year when a type was made at its end', async () => {
      await addType('Study', { minutesPerYear: 12_000, carryOverLimitMinutes: 2_400 });
      const stays = await t.make.employee(companyId);
      const leaves = await t.make.employee(companyId, { endDate: '2027-01-01' });
      await run();
      const study = async (employeeId: string) =>
        (await ledgerOf(t, employeeId)).filter((entry) => entry.startsWith('Study'));
      expect(await study(stays.id)).toEqual(['Study grant 12000 for 2027-01-01']);
      expect(await study(leaves.id)).toEqual([]);
    });

    it('leaves a type without a limit alone', async () => {
      const type = await addType('Time bank', { minutesPerYear: 0, carryOverLimitMinutes: null });
      const employeeId = await personWith(9_000, { type });
      await run();
      expect(await ledgerOf(t, employeeId)).toContain('Time bank adjustment 9000');
      expect(
        (await ledgerOf(t, employeeId)).filter((entry) => entry.startsWith('Time bank')),
      ).toHaveLength(1);
    });
  });
});
