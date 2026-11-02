import { addDays, eachDay, isWorkingDay, type Day } from '@crewledger/dates';
import { monthly, salaried } from './fixtures';
import { calculatePayslip } from './payslip';
import { payDayOf, periodsFrom } from './periods';
import type { Frequency } from './rules';

describe('periods', () => {
  it('follow the calendar when they are monthly', () => {
    expect(periodsFrom('2026-10-01', '2026-12-31', 'monthly', 0)).toEqual([
      // 31 October is a Saturday.
      { from: '2026-10-01', to: '2026-11-01', payDay: '2026-10-30' },
      { from: '2026-11-01', to: '2026-12-01', payDay: '2026-11-30' },
      { from: '2026-12-01', to: '2027-01-01', payDay: '2026-12-31' },
    ]);
  });

  it('keep the day of the month in February, and refuse one that it does not have', () => {
    const starts = (from: Day) =>
      periodsFrom(from, '2028-04-01', 'monthly', 0).map((period) => period.from);
    expect(starts('2027-12-28')).toEqual(['2027-12-28', '2028-01-28', '2028-02-28', '2028-03-28']);
    expect(() => starts('2027-12-29')).toThrow('a monthly period cannot start after the 28th');
  });

  it('have two weeks when they are fortnightly', () => {
    expect(periodsFrom('2026-10-05', '2026-10-19', 'fortnightly', 5)).toEqual([
      { from: '2026-10-05', to: '2026-10-19', payDay: '2026-10-23' },
      { from: '2026-10-19', to: '2026-11-02', payDay: '2026-11-06' },
    ]);
  });

  it('go on until the last one has the day that was asked for', () => {
    const count = (until: Day) => periodsFrom('2026-10-01', until, 'monthly', 0).length;
    expect([count('2026-09-30'), count('2026-10-31'), count('2026-11-01')]).toEqual([0, 1, 2]);
  });

  it('are paid before or after they end, but not on a weekend', () => {
    // 1 November is a Sunday, and 25 October is one too.
    expect(payDayOf('2026-11-01', 1)).toBe('2026-10-30');
    expect(payDayOf('2026-11-01', 2)).toBe('2026-11-02');
    expect(payDayOf('2026-11-01', -6)).toBe('2026-10-23');
    expect(payDayOf('2026-11-01', -5)).toBe('2026-10-26');
  });

  // Every day on which a schedule can start: 28 in a month, and 14 in a fortnight.
  const starts = (count: number) => eachDay('2026-10-01', addDays('2026-10-01', count));
  it.each<[Frequency, Day[], number, number]>([
    ['monthly', starts(28), 5_400_000, 450_000], // 54,000 ÷ 12
    ['fortnightly', starts(14), 5_200_000, 200_000], // 52,000 ÷ 26
  ])('of two years can all be paid when %s', (frequency, firstDays, annual, perPeriod) => {
    for (const firstDay of firstDays) {
      const twoYearsLater = `2028${firstDay.slice(4)}`;
      const periods = periodsFrom(firstDay, twoYearsLater, frequency, 0);
      expect(periods.length).toBe(frequency === 'monthly' ? 25 : 53);

      let next = firstDay;
      for (const { from, to, payDay } of periods) {
        expect(from).toBe(next);
        expect(isWorkingDay(payDay)).toBe(true);
        const segment = salaried(annual, { from, to });
        const payslip = calculatePayslip(monthly([segment], { frequency, period: { from, to } }));
        expect(payslip.grossMinor).toBe(perPeriod);
        next = to;
      }
      expect(next > twoYearsLater).toBe(true);
    }
  });
});
