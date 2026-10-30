import { contains, daysBetween, isWorkingDay, workingDays, type Day } from '@crewledger/dates';
import { divideRounded } from '@crewledger/money';
import { schemeFor, type Band, type Frequency, type LevyCategory, type Scheme } from './rules';

/** Days from `from` up to but not including `to`. */
interface Days {
  readonly from: Day;
  readonly to: Day;
}

interface Stretch extends Days {
  readonly overtimeEligible: boolean;
  /** Extra time from the timesheet, also when the person is not eligible for overtime. */
  readonly overtimeMinutes: number;
  readonly restDayMinutes: number;
}

export interface SalariedSegment extends Stretch {
  readonly payType: 'salaried';
  readonly annualSalaryMinor: number;
  /** Working days of approved unpaid leave. */
  readonly unpaidDays: number;
}

export interface HourlySegment extends Stretch {
  readonly payType: 'hourly';
  readonly hourlyRateMinor: number;
  readonly regularMinutes: number;
  readonly paidLeaveMinutes: number;
}

/** A stretch of the period at one rate. Step 1 of the specification says where to cut. */
export type Segment = SalariedSegment | HourlySegment;

export interface PublicHoliday {
  readonly day: Day;
  /** The weekly minutes of the person's job on that day. */
  readonly weeklyMinutes: number;
}

export interface Item {
  readonly code: string;
  readonly amountMinor: number;
}

/** Nothing is optional, so that a caller cannot leave out a source of pay without noticing. */
export interface PayslipInput {
  readonly frequency: Frequency;
  readonly period: Days;
  /** The pay details in force on the last employed day of the period. */
  readonly levyCategory: LevyCategory;
  readonly pensionRateBps: number;
  /** In order, and only for days on which the person was employed. */
  readonly segments: readonly Segment[];
  /** The holidays of the person's calendar. Those that earn nothing here are ignored. */
  readonly publicHolidays: readonly PublicHoliday[];
  /** Taxable and not pensionable. The only amounts that may be below zero. */
  readonly oneOffs: readonly Item[];
  readonly preTaxBenefits: readonly Item[];
  readonly postTaxBenefits: readonly Item[];
  /** What earlier periods could not take. */
  readonly arrearsInMinor: number;
}

export type LineKind = 'earning' | 'deduction' | 'employer';

/** Deductions and employer costs are positive amounts. */
export interface Line extends Item {
  readonly kind: LineKind;
}

export interface Payslip {
  readonly grossMinor: number;
  readonly taxableMinor: number;
  readonly netMinor: number;
  /**
   * What the employee owed before this payslip, and what they owe after it. A correction only
   * counts the arrears that its own period added, so do not use these as someone's balance.
   * The `arrears` table holds that.
   */
  readonly arrearsInMinor: number;
  readonly arrearsOutMinor: number;
  /** In the order of the specification. Lines of zero are left out. */
  readonly lines: readonly Line[];
}

const SCHEME_CODES: ReadonlySet<string> = new Set([
  'SALARY',
  'UNPAID_LEAVE',
  'HOURS',
  'PAID_LEAVE',
  'HOLIDAY',
  'OVERTIME',
  'REST_DAY',
  'PENSION',
  'SOLIDARITY',
  'INCOME_LEVY',
  'ARREARS',
  'EMPLOYER_PENSION',
  'EMPLOYER_SOLIDARITY',
]);

const BPS = 10_000;
const MINUTES_PER_HOUR = 60;
const WORKING_DAYS_PER_WEEK = 5;
/** The fewest and the most days a period can have. */
const PERIOD_DAYS = { monthly: [28, 31], fortnightly: [14, 14] } as const;

/** Calculates one payslip as docs/payroll/specification.md describes it. */
export function calculatePayslip(input: PayslipInput): Payslip {
  const scheme = schemeFor(input.period.from);
  check(input, scheme);
  const periods = scheme.periodsPerYear[input.frequency];

  const regular = input.segments.flatMap((segment) => segmentEarnings(segment, input, scheme));
  const earnings = [...regular, ...input.oneOffs.map((item) => line('earning', item))];
  const grossMinor = total(earnings);
  const pay = Math.max(0, grossMinor);

  const pensionable = Math.min(total(regular), fraction([scheme.pension.ceilingMinor], [periods]));
  const solidarityBase = Math.min(pay, fraction([scheme.solidarity.ceilingMinor], [periods]));
  const share = (amountMinor: number, bps: number) => fraction([amountMinor, bps], [BPS]);

  const deductions: Line[] = [];
  let left = pay;
  // Starts with what is missing when gross is below zero.
  let arrears = pay - grossMinor;
  const take = (code: string, wanted: number): number => {
    const amountMinor = Math.min(wanted, left);
    left -= amountMinor;
    deductions.push({ kind: 'deduction', code, amountMinor });
    return amountMinor;
  };
  const takeOrCarry = ({ code, amountMinor }: Item): number => {
    const taken = take(code, amountMinor);
    arrears += amountMinor - taken;
    return taken;
  };

  const pension = take('PENSION', share(pensionable, input.pensionRateBps));
  take('SOLIDARITY', share(solidarityBase, scheme.solidarity.employeeBps));
  const preTax = input.preTaxBenefits.reduce((sum, item) => sum + takeOrCarry(item), 0);
  const taxableMinor = pay - pension - preTax;
  take('INCOME_LEVY', incomeLevy(taxableMinor, scheme.incomeLevy[input.levyCategory], periods));
  takeOrCarry({ code: 'ARREARS', amountMinor: input.arrearsInMinor });
  input.postTaxBenefits.forEach(takeOrCarry);

  // Based on what was earned, not on what the employee's own lines could take.
  const employer = [
    line('employer', {
      code: 'EMPLOYER_PENSION',
      amountMinor: share(
        pensionable,
        Math.min(input.pensionRateBps, scheme.pension.employerMaxBps),
      ),
    }),
    line('employer', {
      code: 'EMPLOYER_SOLIDARITY',
      amountMinor: share(pay, scheme.solidarity.employerBps),
    }),
  ];

  return {
    grossMinor,
    taxableMinor,
    netMinor: left,
    arrearsInMinor: input.arrearsInMinor,
    arrearsOutMinor: arrears,
    lines: [...earnings, ...deductions, ...employer].filter((each) => each.amountMinor !== 0),
  };
}

/** Gross plus employer costs. */
export function payrollCost(payslip: Payslip): number {
  return total(payslip.lines.filter(({ kind }) => kind !== 'deduction'));
}

export function total(items: readonly Item[]): number {
  return items.reduce((sum, item) => sum + item.amountMinor, 0);
}

function line(kind: LineKind, { code, amountMinor }: Item): Line {
  return { kind, code, amountMinor };
}

/** Multiplies everything first, then divides and rounds once. */
function fraction(factors: readonly number[], divisors: readonly number[]): number {
  const product = (values: readonly number[]) =>
    values.reduce((result, value) => result * BigInt(value), 1n);
  return divideRounded(product(factors), product(divisors));
}

function segmentEarnings(segment: Segment, input: PayslipInput, scheme: Scheme): Line[] {
  const earning = (code: string, factors: number[], divisors: number[]): Line =>
    line('earning', { code, amountMinor: fraction(factors, divisors) });

  // The hourly rate behind a salary is rarely a whole number, so it stays a fraction.
  const [rate, perHours] =
    segment.payType === 'salaried'
      ? [segment.annualSalaryMinor, scheme.hoursPerYear]
      : [segment.hourlyRateMinor, 1];
  const premium = (code: string, minutes: number, bps: number) =>
    earning(code, [rate, minutes, bps], [perHours, MINUTES_PER_HOUR, BPS]);
  const premiums = segment.overtimeEligible
    ? [
        premium('OVERTIME', segment.overtimeMinutes, scheme.overtimeBps),
        premium('REST_DAY', segment.restDayMinutes, scheme.restDayBps),
      ]
    : [];

  if (segment.payType === 'salaried') {
    const yearInWorkingDays = [
      scheme.periodsPerYear[input.frequency],
      workingDays(input.period.from, input.period.to),
    ];
    return [
      earning('SALARY', [rate, workingDays(segment.from, segment.to)], yearInWorkingDays),
      earning('UNPAID_LEAVE', [-rate, segment.unpaidDays], yearInWorkingDays),
      ...premiums,
    ];
  }

  const plainExtra = segment.overtimeEligible
    ? 0
    : segment.overtimeMinutes + segment.restDayMinutes;
  return [
    earning('HOURS', [rate, segment.regularMinutes + plainExtra], [MINUTES_PER_HOUR]),
    earning('PAID_LEAVE', [rate, segment.paidLeaveMinutes], [MINUTES_PER_HOUR]),
    ...input.publicHolidays
      .filter(({ day }) => contains(segment, day) && isWorkingDay(day))
      .map(({ weeklyMinutes }) =>
        earning('HOLIDAY', [rate, weeklyMinutes], [WORKING_DAYS_PER_WEEK, MINUTES_PER_HOUR]),
      ),
    ...premiums,
  ];
}

/** The levy on a full year of the same pay, and one period's share of it, rounded once. */
function incomeLevy(taxableMinor: number, bands: readonly Band[], periods: number): number {
  const yearly = BigInt(taxableMinor) * BigInt(periods);
  let from = 0n;
  let levy = 0n;
  for (const { upToMinor, rateBps } of bands) {
    const to = upToMinor === null || yearly < BigInt(upToMinor) ? yearly : BigInt(upToMinor);
    levy += (to - from) * BigInt(rateBps);
    from = to;
  }
  return divideRounded(levy, BigInt(BPS) * BigInt(periods));
}

/** Refuses input that cannot be right. The messages name no amounts, because they get logged. */
function check(input: PayslipInput, scheme: Scheme): void {
  const { frequency, period, segments, publicHolidays } = input;
  // The wrong frequency would pay everyone on a schedule about double, or half.
  const [fewest, most] = PERIOD_DAYS[frequency];
  const days = daysBetween(period.from, period.to);
  if (days < fewest || days > most) {
    throw new RangeError(`a ${frequency} period cannot have ${days} days`);
  }

  let end = period.from;
  for (const segment of segments) {
    if (segment.from < period.from || segment.to > period.to) {
      throw new RangeError('segments must be inside the period');
    }
    if (segment.from < end || daysBetween(segment.from, segment.to) <= 0) {
      throw new RangeError('segments must be in order and must not overlap');
    }
    end = segment.to;
    assertCount('overtimeMinutes', segment.overtimeMinutes);
    assertCount('restDayMinutes', segment.restDayMinutes);
    if (segment.payType === 'hourly') {
      assertCount('hourlyRateMinor', segment.hourlyRateMinor);
      assertCount('regularMinutes', segment.regularMinutes);
      assertCount('paidLeaveMinutes', segment.paidLeaveMinutes);
      continue;
    }
    assertCount('annualSalaryMinor', segment.annualSalaryMinor);
    assertCount('unpaidDays', segment.unpaidDays);
    if (segment.unpaidDays > workingDays(segment.from, segment.to)) {
      throw new RangeError('a segment has more unpaid days than working days');
    }
  }

  if (new Set(publicHolidays.map(({ day }) => day)).size !== publicHolidays.length) {
    throw new RangeError('a public holiday is listed twice');
  }
  publicHolidays.forEach(({ weeklyMinutes }) => assertCount('weeklyMinutes', weeklyMinutes));

  assertCount('pensionRateBps', input.pensionRateBps);
  if (input.pensionRateBps > scheme.pension.maxBps) {
    throw new RangeError('pensionRateBps is above the highest rate');
  }
  assertCount('arrearsInMinor', input.arrearsInMinor);

  const benefits = [...input.preTaxBenefits, ...input.postTaxBenefits];
  benefits.forEach(({ code, amountMinor }) => assertCount(code, amountMinor));
  for (const { code, amountMinor } of [...input.oneOffs, ...benefits]) {
    if (SCHEME_CODES.has(code)) throw new RangeError(`${code} is a line of the scheme`);
    if (!Number.isSafeInteger(amountMinor)) throw new RangeError(`${code} must be a whole number`);
  }
}

export function assertCount(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a whole number of zero or more`);
  }
}
