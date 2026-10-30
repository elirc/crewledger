import { calculatePayslip, payrollCost, schemeFor, type LevyCategory, type PayslipInput } from '.';
import {
  amounts,
  FORTNIGHT,
  fortnightly,
  hourly,
  item,
  monthly,
  OCTOBER,
  salaried,
} from './fixtures';

describe('earnings', () => {
  it('pays the same for a full month, however many working days it has', () => {
    const february = { from: '2026-02-01', to: '2026-03-01' };
    const payslip = calculatePayslip(
      monthly([salaried(54_000_00, february)], { period: february }),
    );
    expect(payslip.grossMinor).toBe(4_500_00);
  });

  it('pays nothing for employment that only covers a weekend', () => {
    const weekend = { from: '2026-10-31', to: '2026-11-01' };
    expect(calculatePayslip(monthly([salaried(54_000_00, weekend)]))).toEqual({
      grossMinor: 0,
      taxableMinor: 0,
      netMinor: 0,
      arrearsInMinor: 0,
      arrearsOutMinor: 0,
      lines: [],
    });
  });

  it('rounds half a unit of unpaid leave away from zero', () => {
    // 132,001.32 / (12 x 22) is 500.005 a day.
    const payslip = calculatePayslip(monthly([salaried(132_001_32, { unpaidDays: 1 })]));
    expect(amounts(payslip).slice(0, 2)).toEqual([
      ['SALARY', 11_000_11],
      ['UNPAID_LEAVE', -500_01],
    ]);
  });

  it('keeps the hourly rate behind a salary exact', () => {
    // 54,000 / 2080 is 25.9615... an hour. Rounding it first would give 778.80 and 103.84.
    const extra = { overtimeMinutes: 20 * 60, restDayMinutes: 2 * 60 };
    const eligible = salaried(54_000_00, { ...extra, overtimeEligible: true });
    expect(amounts(calculatePayslip(monthly([eligible]))).slice(0, 3)).toEqual([
      ['SALARY', 4_500_00],
      ['OVERTIME', 778_85],
      ['REST_DAY', 103_85],
    ]);
  });

  it('does not pay extra minutes to salaried people who are not eligible', () => {
    const segment = salaried(54_000_00, { overtimeMinutes: 1200, restDayMinutes: 120 });
    expect(calculatePayslip(monthly([segment])).grossMinor).toBe(4_500_00);
  });

  it('pays extra minutes at the plain rate to hourly people who are not eligible', () => {
    // 4922 minutes in one line. Rounding the three kinds of time apart would lose a unit.
    const segment = hourly(18_75, {
      regularMinutes: 4801,
      overtimeMinutes: 61,
      restDayMinutes: 60,
    });
    expect(amounts(calculatePayslip(fortnightly([segment])))[0]).toEqual(['HOURS', 1_538_13]);
  });

  it('pays hourly people for paid leave and for holidays on working days', () => {
    const segments = [
      hourly(18_75, { from: '2026-10-05', to: '2026-10-12', paidLeaveMinutes: 480 }),
      hourly(20_00, { from: '2026-10-12', to: '2026-10-19', regularMinutes: 60 }),
    ];
    const publicHolidays = [
      { day: '2026-10-02', weeklyMinutes: 2250 }, // before the period
      { day: '2026-10-09', weeklyMinutes: 2250 }, // 18.75 x 7.5 = 140.625
      { day: '2026-10-12', weeklyMinutes: 2400 }, // the first day at the new rate
      { day: '2026-10-17', weeklyMinutes: 2400 }, // a Saturday
    ];
    const { lines } = calculatePayslip(fortnightly(segments, { publicHolidays }));
    expect(lines.filter(({ kind }) => kind === 'earning')).toEqual([
      { kind: 'earning', code: 'PAID_LEAVE', amountMinor: 150_00 },
      { kind: 'earning', code: 'HOLIDAY', amountMinor: 140_63 },
      { kind: 'earning', code: 'HOURS', amountMinor: 20_00 },
      { kind: 'earning', code: 'HOLIDAY', amountMinor: 160_00 },
    ]);
  });

  it('has no holiday line for salaried people', () => {
    const publicHolidays = [{ day: '2026-10-12', weeklyMinutes: 2400 }];
    const payslip = calculatePayslip(monthly([salaried(54_000_00)], { publicHolidays }));
    expect(payslip.grossMinor).toBe(4_500_00);
  });
});

describe('deductions', () => {
  it.each<[LevyCategory, number, number]>([
    ['A', 12_000_00, 0],
    ['A', 42_000_00, 450_00],
    ['A', 96_000_00, 1_755_00],
    ['A', 108_000_00, 2_135_00],
    ['B', 15_000_00, 0],
    ['B', 42_000_00, 405_00],
    ['C', 12_000_00, 180_00],
    ['C', 42_000_00, 630_00],
  ])('levies category %s on %i a year', (levyCategory, salary, expected) => {
    const input = monthly([salaried(salary)], { levyCategory, pensionRateBps: 0 });
    const levy = calculatePayslip(input).lines.find(({ code }) => code === 'INCOME_LEVY');
    expect(levy?.amountMinor ?? 0).toBe(expected);
  });

  it('rounds a yearly ceiling to a fortnight before using it', () => {
    // Ceilings of 3,461.54 and 2,769.23. The levy is 32,269.9696 / 26.
    const segment = salaried(130_000_00, { from: '2026-10-05', to: '2026-10-19' });
    const payslip = calculatePayslip(fortnightly([segment]));
    expect(amounts(payslip)).toEqual([
      ['SALARY', 5_000_00],
      ['PENSION', 173_08],
      ['SOLIDARITY', 96_92],
      ['INCOME_LEVY', 1_241_15],
      ['EMPLOYER_PENSION', 138_46],
      ['EMPLOYER_SOLIDARITY', 262_50],
    ]);
    expect(payslip.netMinor).toBe(3_488_85);
  });

  it('reduces the pension without turning the rest into arrears', () => {
    // 5% of 4,500.00 is 225.00, but only 150.00 is left after the recovery.
    const payslip = calculatePayslip(
      monthly([salaried(54_000_00)], { oneOffs: [item('RECOVERY', -4_350_00)] }),
    );
    expect(amounts(payslip)).toEqual([
      ['SALARY', 4_500_00],
      ['RECOVERY', -4_350_00],
      ['PENSION', 150_00],
      ['EMPLOYER_PENSION', 180_00],
      ['EMPLOYER_SOLIDARITY', 7_88],
    ]);
    expect(payslip).toMatchObject({ grossMinor: 150_00, netMinor: 0, arrearsOutMinor: 0 });
  });

  it('turns a gross below zero into arrears, with the benefits it could not take', () => {
    const payslip = calculatePayslip(
      monthly([salaried(54_000_00)], {
        oneOffs: [item('RECOVERY', -5_000_00)],
        preTaxBenefits: [item('BENEFIT_HEALTH', 145_00)],
        postTaxBenefits: [item('BENEFIT_GYM', 32_50)],
        arrearsInMinor: 20_00,
      }),
    );
    expect(payslip).toMatchObject({
      grossMinor: -500_00,
      taxableMinor: 0,
      netMinor: 0,
      arrearsOutMinor: 697_50,
    });
  });

  it('collects arrears after the levy and before post-tax benefits', () => {
    // One working day: 136.36, less 6.82 and 4.77, leaves 124.77.
    const oneDay = [salaried(36_000_00, { from: '2026-10-30' })];
    const postTaxBenefits = [item('BENEFIT_LIFE', 60_00)];
    const some = calculatePayslip(monthly(oneDay, { arrearsInMinor: 100_00, postTaxBenefits }));
    expect(amounts(some).slice(3, 5)).toEqual([
      ['ARREARS', 100_00],
      ['BENEFIT_LIFE', 24_77],
    ]);
    expect(some).toMatchObject({ netMinor: 0, arrearsOutMinor: 35_23 });

    const more = calculatePayslip(monthly(oneDay, { arrearsInMinor: 200_00, postTaxBenefits }));
    expect(amounts(more)[3]).toEqual(['ARREARS', 124_77]);
    expect(more).toMatchObject({ netMinor: 0, arrearsOutMinor: 135_23 });
  });

  it('carries every benefit forward after a month without pay', () => {
    const payslip = calculatePayslip(
      monthly([salaried(54_000_00, { unpaidDays: 22 })], {
        preTaxBenefits: [item('BENEFIT_HEALTH', 145_00)],
        postTaxBenefits: [item('BENEFIT_GYM', 32_50)],
      }),
    );
    expect(amounts(payslip)).toEqual([
      ['SALARY', 4_500_00],
      ['UNPAID_LEAVE', -4_500_00],
    ]);
    expect(payslip).toMatchObject({ grossMinor: 0, netMinor: 0, arrearsOutMinor: 177_50 });
  });
});

it('adds employer costs to gross for the payroll cost', () => {
  expect(payrollCost(calculatePayslip(monthly([salaried(54_000_00)])))).toBe(4_916_25);
});

describe('input that cannot be right', () => {
  const salary = salaried(54_000_00);
  const early = salaried(54_000_00, { to: '2026-10-15' });
  const late = salaried(60_000_00, { from: '2026-10-15' });
  const holiday = { day: '2026-10-12', weeklyMinutes: 2400 };

  it.each<[string, PayslipInput, RegExp]>([
    ['an empty period', monthly([], { period: { ...OCTOBER, to: OCTOBER.from } }), / 0 days/],
    ['a fortnight paid as a month', monthly([], { period: FORTNIGHT }), /monthly .* 14 days/],
    ['a month paid as a fortnight', fortnightly([], { period: OCTOBER }), /fortnightly .* 31 days/],
    [
      'a period before the scheme',
      monthly([], { period: { from: '2019-12-01', to: '2020-01-01' } }),
      /no payroll scheme/,
    ],
    ['a segment that starts too early', monthly([salaried(1, { from: '2026-09-30' })]), /inside/],
    ['a segment that ends too late', monthly([salaried(1, { to: '2026-11-02' })]), /inside/],
    ['overlapping segments', monthly([salaried(1, { to: '2026-10-16' }), late]), /overlap/],
    ['segments out of order', monthly([late, early]), /order/],
    ['an empty segment', monthly([salaried(1, { to: OCTOBER.from })]), /overlap/],
    ['more unpaid days than working days', monthly([salaried(1, { unpaidDays: 23 })]), /unpaid/],
    ['half an unpaid day', monthly([salaried(1, { unpaidDays: 0.5 })]), /unpaidDays/],
    ['a fraction of a minor unit', monthly([salaried(0.1)]), /annualSalaryMinor/],
    ['minutes below zero', fortnightly([hourly(1, { regularMinutes: -1 })]), /regularMinutes/],
    [
      'a holiday that is listed twice',
      monthly([salary], { publicHolidays: [holiday, holiday] }),
      /twice/,
    ],
    ['a pension above 15%', monthly([salary], { pensionRateBps: 1501 }), /highest/],
    ['arrears below zero', monthly([salary], { arrearsInMinor: -1 }), /arrearsInMinor/],
    ['a benefit below zero', monthly([salary], { postTaxBenefits: [item('GYM', -1)] }), /GYM/],
    [
      'a one-off with a code of the scheme',
      monthly([salary], { oneOffs: [item('SALARY', 1)] }),
      /SALARY/,
    ],
  ])('refuses %s', (_, input, message) => {
    expect(() => calculatePayslip(input)).toThrow(message);
    expect(() => calculatePayslip(input)).toThrow(RangeError);
  });

  it('accepts segments that touch, and a gap between two', () => {
    expect(calculatePayslip(monthly([early, late])).grossMinor).toBe(4_772_72);
    const back = salaried(60_000_00, { from: '2026-10-19' });
    expect(calculatePayslip(monthly([early, back])).grossMinor).toBe(4_318_18);
  });
});

it('chooses the rules by the first day of the period', () => {
  expect(schemeFor('2026-10-01').name).toBe('Common Payroll Scheme');
  expect(() => schemeFor('2019-12-31')).toThrow(RangeError);
});
