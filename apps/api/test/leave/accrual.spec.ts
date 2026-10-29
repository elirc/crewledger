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
    const { opened = '2026-01-15', status } = options;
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
    const inZone = async (timeZone: string) => {
      const companyId = await open(timeZone);
      await doneUntil(companyId, '2026-09-01');
      return t.make.employee(companyId);
    };
    const oslo = await inZone('Europe/Oslo');
    const chicago = await inZone('America/Chicago');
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
    // What is left gets paid out, so the last month counts. The new grant is for who stays.
    expect(await ledgerOf(t, left.id)).toEqual(['annual accrual 545 for 2026-10-01']);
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
    const companyId = await open();
    const employee = await t.make.employee(companyId);
    await doneUntil(companyId, '2026-09-01');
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
    const personWith = async (minutes: number, options: { type?: string; when?: Date } = {}) => {
      const { id: employeeId } = await t.make.employee(companyId);
      await enter(employeeId, minutes, options);
      return employeeId;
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
      await run();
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

    it('leaves a type without a limit alone', async () => {
      const { id: type } = await t.prisma.leaveType.create({
        data: { companyId, name: 'Time bank', paid: true },
      });
      await t.prisma.leavePolicy.create({
        data: {
          companyId,
          typeId: type,
          minutesPerYear: 0,
          accruesMonthly: false,
          carryOverLimitMinutes: null,
          allowsNegative: false,
        },
      });
      const employeeId = await personWith(9_000, { type });
      await run();
      expect(await ledgerOf(t, employeeId)).toContain('Time bank adjustment 9000');
      expect(
        (await ledgerOf(t, employeeId)).filter((entry) => entry.startsWith('Time bank')),
      ).toHaveLength(1);
    });
  });
});
