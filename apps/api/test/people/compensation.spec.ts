import { toDate, toDay, type Day } from '@crewledger/dates';
import type { Employee } from '@crewledger/db';
import { CompensationService, type PayChange } from '../../src/modules/people';
import { Clock } from '../../src/platform/clock';
import { startApp, type TestApp } from '../app';

describe('pay over time', () => {
  let t: TestApp;
  let compensation: CompensationService;
  let companyId: string;
  let dana: Employee;

  beforeAll(async () => {
    t = await startApp();
    compensation = t.app.get(CompensationService);
  });
  afterAll(() => t.stop());

  // Dana starts on 5 January at 48,000.
  beforeEach(async () => {
    await t.reset();
    companyId = (await t.make.company()).id;
    dana = await t.make.employee(companyId, { firstName: 'Dana', startDate: '2026-01-05' });
    await onDay('2026-01-05', () => change(4_800_000, '2026-01-05'));
  });
  afterEach(() => jest.restoreAllMocks());

  const onDay = async (day: Day, work: () => Promise<unknown>) => {
    jest.spyOn(t.app.get(Clock), 'now').mockReturnValue(new Date(`${day}T15:00:00Z`));
    await work();
  };
  const change = (
    amountMinor: number,
    effectiveFrom: Day,
    effectiveTo: Day | null = null,
    more: Partial<PayChange> = {},
  ) =>
    t.prisma.$transaction((tx) =>
      compensation.recordChange(tx, {
        companyId,
        employeeId: dana.id,
        payType: 'salaried',
        amountMinor,
        overtimeEligible: false,
        reason: '',
        effectiveFrom,
        effectiveTo,
        recordedBy: '0197a5b0-0000-7000-8000-000000000001',
        ...more,
      }),
    );
  const everyRow = () =>
    t.prisma.compensationRecord.findMany({
      where: { employeeId: dana.id },
      orderBy: [{ recordedAt: 'asc' }, { effectiveFrom: 'asc' }, { id: 'asc' }],
    });
  const currentRows = async () =>
    (await everyRow())
      .filter((row) => row.supersededAt === null)
      .sort((a, b) => a.effectiveFrom.getTime() - b.effectiveFrom.getTime());
  /** Each current row as [amount in whole units, first day, first day after]. */
  const current = async () =>
    (await currentRows()).map((row) => [
      row.annualSalaryMinor! / 100,
      toDay(row.effectiveFrom),
      row.effectiveTo && toDay(row.effectiveTo),
    ]);
  const events = () => t.prisma.outboxEvent.findMany({ orderBy: { id: 'asc' } });

  describe('a change', () => {
    it('leaves the rows of the example in docs/data-model.md', async () => {
      await onDay('2026-06-25', () => change(5_100_000, '2026-07-01'));
      await onDay('2026-07-20', () => change(5_100_000, '2026-06-01'));
      const rows = (await everyRow()).map((row) => [
        row.annualSalaryMinor! / 100,
        toDay(row.effectiveFrom),
        row.effectiveTo && toDay(row.effectiveTo),
        toDay(row.recordedAt),
        row.supersededAt && toDay(row.supersededAt),
      ]);
      expect(rows).toEqual([
        [48_000, '2026-01-05', null, '2026-01-05', '2026-06-25'],
        [48_000, '2026-01-05', '2026-07-01', '2026-06-25', '2026-07-20'],
        [51_000, '2026-07-01', null, '2026-06-25', '2026-07-20'],
        [48_000, '2026-01-05', '2026-06-01', '2026-07-20', null],
        [51_000, '2026-06-01', null, '2026-07-20', null],
      ]);
    });

    it('can cover a few days in the middle', async () => {
      await change(5_000_000, '2026-03-01', '2026-04-01');
      expect(await current()).toEqual([
        [48_000, '2026-01-05', '2026-03-01'],
        [50_000, '2026-03-01', '2026-04-01'],
        [48_000, '2026-04-01', null],
      ]);
    });

    it('cuts the rows at both ends, replaces those between and leaves the others alone', async () => {
      await change(4_900_000, '2026-03-01');
      await change(5_000_000, '2026-05-01');
      await change(5_100_000, '2026-06-01');
      await change(5_200_000, '2026-08-01');
      const before = await currentRows();
      await change(6_000_000, '2026-04-01', '2026-07-01', { replacesLaterPay: true });
      expect(await current()).toEqual([
        [48_000, '2026-01-05', '2026-03-01'],
        [49_000, '2026-03-01', '2026-04-01'],
        [60_000, '2026-04-01', '2026-07-01'],
        [51_000, '2026-07-01', '2026-08-01'],
        [52_000, '2026-08-01', null],
      ]);
      const after = (await currentRows()).map((row) => row.id);
      expect([after.at(0), after.at(-1)]).toEqual([before.at(0)!.id, before.at(-1)!.id]);
    });

    it('may start on the very first day', async () => {
      await change(5_000_000, '2026-01-05');
      expect(await current()).toEqual([[50_000, '2026-01-05', null]]);
    });

    it('is announced and audited with its days and without the amount', async () => {
      await change(5_000_000, '2026-03-01', '2026-04-01');
      expect((await events()).at(-1)).toMatchObject({
        companyId,
        type: 'compensation.changed',
        payload: {
          employeeId: dana.id,
          effectiveFrom: '2026-03-01',
          effectiveTo: '2026-04-01',
        },
      });
      const entries = await t.prisma.auditEntry.findMany({ where: { targetId: dana.id } });
      expect(entries).toHaveLength(2);
      expect(entries.at(-1)).toMatchObject({ companyId, action: 'compensation.changed' });
      expect(JSON.stringify([entries, await events()])).not.toContain('5000000');
    });

    it('does nothing when all of it was true already', async () => {
      await change(5_000_000, '2026-03-01');
      const [rows, announced] = [await everyRow(), await events()];
      await change(5_000_000, '2026-03-01');
      await change(5_000_000, '2026-05-01', '2026-06-01');
      expect(await everyRow()).toEqual(rows);
      expect(await events()).toEqual(announced);
    });

    it('does not replace a later one unless it says so, also when it is applied again', async () => {
      const november = () => change(5_200_000, '2026-11-01');
      await november();
      await change(5_500_000, '2027-01-01');
      const both = [
        [48_000, '2026-01-05', '2026-11-01'],
        [52_000, '2026-11-01', '2027-01-01'],
        [55_000, '2027-01-01', null],
      ];
      await expect(november()).rejects.toMatchObject({ code: 'later_pay' });
      expect(await current()).toEqual(both);
      // Up to the later one there is nothing to lose.
      await change(5_200_000, '2026-11-01', '2027-01-01');
      expect(await current()).toEqual(both);
      await change(5_200_000, '2026-11-01', null, { replacesLaterPay: true });
      expect(await current()).toEqual([
        [48_000, '2026-01-05', '2026-11-01'],
        [52_000, '2026-11-01', null],
      ]);
    });

    it('keeps to the days of the employment', async () => {
      const left = await t.make.employee(companyId, {
        startDate: '2026-01-05',
        endDate: '2026-12-01',
        annualSalaryMinor: 4_000_000,
      });
      const changeFor = (from: Day, to: Day | null) =>
        change(5_000_000, from, to, { employeeId: left.id });
      for (const [from, to] of [
        ['2026-01-04', null],
        ['2026-11-01', '2026-12-02'],
        ['2026-12-01', null],
        ['2026-03-01', '2026-03-01'],
      ] as const) {
        await expect(changeFor(from, to)).rejects.toMatchObject({ code: 'outside_employment' });
      }
      await changeFor('2026-11-30', null);
      const last = await t.prisma.compensationRecord.findFirstOrThrow({
        where: { employeeId: left.id, annualSalaryMinor: 5_000_000 },
      });
      expect(toDay(last.effectiveTo!)).toBe('2026-12-01');
    });

    it('does not lose another one that is made at the same time', async () => {
      await Promise.all([
        change(5_000_000, '2026-03-01', '2026-04-01'),
        change(5_200_000, '2026-05-01', '2026-06-01'),
      ]);
      expect(await current()).toEqual([
        [48_000, '2026-01-05', '2026-03-01'],
        [50_000, '2026-03-01', '2026-04-01'],
        [48_000, '2026-04-01', '2026-05-01'],
        [52_000, '2026-05-01', '2026-06-01'],
        [48_000, '2026-06-01', null],
      ]);
    });

    it('cannot be made from another company', async () => {
      const other = (await t.make.company()).id;
      await expect(
        change(5_000_000, '2026-03-01', null, { companyId: other }),
      ).rejects.toMatchObject({ code: 'not_found' });
    });
  });

  describe('the rates of a period', () => {
    const october = ['2026-10-01', '2026-11-01'] as const;
    const of = async (employeeId: string, [from, to]: readonly [Day, Day] = october) =>
      (await compensation.ratesBetween(companyId, [employeeId], from, to)).get(employeeId);
    const salaried = { payType: 'salaried', overtimeEligible: false };

    // Example 2 of the payroll specification.
    it('are split on the day of a raise', async () => {
      await change(6_000_000, '2026-02-01');
      await change(6_600_000, '2026-10-15');
      expect(await of(dana.id)).toEqual([
        { from: '2026-10-01', to: '2026-10-15', amountMinor: 6_000_000, ...salaried },
        { from: '2026-10-15', to: '2026-11-01', amountMinor: 6_600_000, ...salaried },
      ]);
    });

    it('include a raise on the last day of the period and not one on the day after', async () => {
      await change(6_000_000, '2026-10-31');
      await change(6_600_000, '2026-11-01');
      expect(await of(dana.id)).toEqual([
        { from: '2026-10-01', to: '2026-10-31', amountMinor: 4_800_000, ...salaried },
        { from: '2026-10-31', to: '2026-11-01', amountMinor: 6_000_000, ...salaried },
      ]);
    });

    it('leave out pay that ended on the first day of the period', async () => {
      await change(6_000_000, '2026-10-01');
      expect(await of(dana.id)).toEqual([
        { from: '2026-10-01', to: '2026-11-01', amountMinor: 6_000_000, ...salaried },
      ]);
    });

    it('cover only the days someone is employed', async () => {
      const { id } = await t.make.employee(companyId, {
        startDate: '2026-10-19',
        endDate: '2026-10-24',
        hourlyRateMinor: 1_875,
        overtimeEligible: true,
      });
      expect(await of(id)).toEqual([
        {
          from: '2026-10-19',
          to: '2026-10-24',
          payType: 'hourly',
          amountMinor: 1_875,
          overtimeEligible: true,
        },
      ]);
    });

    it('stop with the employment, even when a record does not', async () => {
      await t.prisma.employee.update({
        where: { id: dana.id },
        data: { endDate: toDate('2026-10-20') },
      });
      expect(await of(dana.id)).toEqual([
        { from: '2026-10-01', to: '2026-10-20', amountMinor: 4_800_000, ...salaried },
      ]);
    });

    it('are not split where only the reason is different', async () => {
      await change(4_800_000, '2026-10-20', null, { reason: 'Moved to another team' });
      expect(await current()).toHaveLength(2);
      expect(await of(dana.id)).toEqual([
        { from: '2026-10-01', to: '2026-11-01', amountMinor: 4_800_000, ...salaried },
      ]);
      await change(4_800_000, '2026-10-26', null, { overtimeEligible: true });
      expect((await of(dana.id))!.map((segment) => segment.from)).toEqual([
        '2026-10-01',
        '2026-10-26',
      ]);
    });

    it('are empty for someone without pay, and for someone of another company', async () => {
      const unpaid = await t.make.employee(companyId);
      const stranger = await t.make.employee((await t.make.company()).id, {
        annualSalaryMinor: 4_000_000,
      });
      const rates = await compensation.ratesBetween(
        companyId,
        [unpaid.id, stranger.id, dana.id],
        ...october,
      );
      expect([unpaid.id, stranger.id, dana.id].map((id) => rates.get(id)!.length)).toEqual([
        0, 0, 1,
      ]);
    });
  });
});
