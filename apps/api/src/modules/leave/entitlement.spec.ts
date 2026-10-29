import { monthlyAccrual, monthOf, yearlyGrant, yearOf } from './entitlement';

const YEAR = 12_000;
const FULL = 2_400;
const always = (weeklyMinutes = FULL) => [{ from: '2020-01-01', to: null, weeklyMinutes }];

describe('periods', () => {
  it.each([
    ['2026-02-28', { from: '2026-02-01', to: '2026-03-01' }],
    ['2026-12-01', { from: '2026-12-01', to: '2027-01-01' }],
    ['2026-01-31', { from: '2026-01-01', to: '2026-02-01' }],
  ])('has the month of %s', (day, month) => expect(monthOf(day)).toEqual(month));

  it('has the year of a day', () => {
    expect(yearOf('2026-12-31')).toEqual({ from: '2026-01-01', to: '2027-01-01' });
  });
});

describe('monthly accrual', () => {
  const october = monthOf('2026-10-01');

  it('is a twelfth of the year', () => {
    expect(monthlyAccrual(YEAR, always(), october)).toBe(1_000);
  });

  it('goes with the hours in a week', () => {
    expect(monthlyAccrual(YEAR, always(1_200), october)).toBe(500);
    expect(monthlyAccrual(YEAR, always(1_440), october)).toBe(600);
  });

  it.each([
    [10_000, FULL, 10_000],
    [10_000, 1_200, 5_000],
    [9_999, 1_000, 4_166], // 4,166.25
    [7, FULL, 7],
  ])('of %i a year at %i a week adds up to %i', (minutesPerYear, weeklyMinutes, total) => {
    const months = Array.from({ length: 12 }, (_, index) =>
      monthOf(`2026-${String(index + 1).padStart(2, '0')}-01`),
    );
    const parts = months.map((month) =>
      monthlyAccrual(minutesPerYear, always(weeklyMinutes), month),
    );
    expect(parts.reduce((sum, part) => sum + part, 0)).toBe(total);
    expect(Math.max(...parts) - Math.min(...parts)).toBeLessThanOrEqual(1);
  });

  // October 2026 has 22 working days, and starts on a Thursday.
  it('counts the working days that someone was employed', () => {
    const from19 = [{ from: '2026-10-19', to: null, weeklyMinutes: FULL }];
    // 10 of 22, and 1,000 × 10 ÷ 22 is 454.5.
    expect(monthlyAccrual(YEAR, from19, october)).toBe(455);
    const until19 = [{ from: '2020-01-01', to: '2026-10-19', weeklyMinutes: FULL }];
    // 12 of 22, and 1,000 × 12 ÷ 22 is 545.45.
    expect(monthlyAccrual(YEAR, until19, october)).toBe(545);
  });

  it('is whole for someone who starts on the first working day', () => {
    // 1 August 2026 is a Saturday.
    const jobs = [{ from: '2026-08-03', to: null, weeklyMinutes: FULL }];
    expect(monthlyAccrual(YEAR, jobs, monthOf('2026-08-01'))).toBe(1_000);
  });

  it('counts each day with the hours of that day', () => {
    // 10 days with 40 hours and 12 with 20: (1,000 × 10 + 500 × 12) ÷ 22 = 727.3
    const jobs = [
      { from: '2020-01-01', to: '2026-10-15', weeklyMinutes: FULL },
      { from: '2026-10-15', to: null, weeklyMinutes: 1_200 },
    ];
    expect(monthlyAccrual(YEAR, jobs, october)).toBe(727);
  });

  it('is nothing outside of the job', () => {
    const later = [{ from: '2026-11-01', to: null, weeklyMinutes: FULL }];
    const before = [{ from: '2020-01-01', to: '2026-10-01', weeklyMinutes: FULL }];
    expect(monthlyAccrual(YEAR, later, october)).toBe(0);
    expect(monthlyAccrual(YEAR, before, october)).toBe(0);
    expect(monthlyAccrual(YEAR, [], october)).toBe(0);
  });
});

describe('yearly grant', () => {
  const year = yearOf('2026-01-01');

  it('is the whole year, in proportion to the hours', () => {
    expect(yearlyGrant(4_800, always(), year)).toBe(4_800);
    expect(yearlyGrant(4_800, always(1_200), year)).toBe(2_400);
  });

  it('is a part of it for someone who joins', () => {
    // 2026 has 261 working days, and 66 of them are in the last quarter.
    const jobs = [{ from: '2026-10-01', to: null, weeklyMinutes: FULL }];
    // 4,800 × 66 ÷ 261 = 1,213.8
    expect(yearlyGrant(4_800, jobs, year)).toBe(1_214);
  });
});
