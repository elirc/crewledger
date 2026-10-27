import type {
  HourlySegment,
  Item,
  Payslip,
  PayslipInput,
  SalariedSegment,
  Segment,
} from './payslip';

/** 22 working days. */
export const OCTOBER = { from: '2026-10-01', to: '2026-11-01' };
/** 10 working days. */
export const FORTNIGHT = { from: '2026-10-05', to: '2026-10-19' };

export function salaried(
  annualSalaryMinor: number,
  rest: Partial<SalariedSegment> = {},
): SalariedSegment {
  return {
    payType: 'salaried',
    ...OCTOBER,
    annualSalaryMinor,
    unpaidDays: 0,
    overtimeEligible: false,
    overtimeMinutes: 0,
    restDayMinutes: 0,
    ...rest,
  };
}

export function hourly(hourlyRateMinor: number, rest: Partial<HourlySegment> = {}): HourlySegment {
  return {
    payType: 'hourly',
    ...FORTNIGHT,
    hourlyRateMinor,
    regularMinutes: 0,
    paidLeaveMinutes: 0,
    overtimeEligible: false,
    overtimeMinutes: 0,
    restDayMinutes: 0,
    ...rest,
  };
}

/** Category A with a pension of 5%, as in most examples. */
export function monthly(segments: Segment[], rest: Partial<PayslipInput> = {}): PayslipInput {
  return {
    frequency: 'monthly',
    period: OCTOBER,
    levyCategory: 'A',
    pensionRateBps: 500,
    segments,
    publicHolidays: [],
    oneOffs: [],
    preTaxBenefits: [],
    postTaxBenefits: [],
    arrearsInMinor: 0,
    ...rest,
  };
}

export function fortnightly(segments: Segment[], rest: Partial<PayslipInput> = {}): PayslipInput {
  return monthly(segments, { frequency: 'fortnightly', period: FORTNIGHT, ...rest });
}

export const item = (code: string, amountMinor: number): Item => ({ code, amountMinor });

export const amounts = (payslip: Payslip) =>
  payslip.lines.map(({ code, amountMinor }) => [code, amountMinor]);
