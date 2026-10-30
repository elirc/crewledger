import { addDays, eachDay } from '@crewledger/dates';
import {
  calculateCorrection,
  calculatePayslip,
  type Item,
  type Payslip,
  type PayslipInput,
  type Segment,
} from '.';
import { FORTNIGHT, hourly, item, monthly, OCTOBER, salaried } from './fixtures';

const PAYSLIPS = 3000;
const PERIODS = 1000;
/** Thousands of assertions take a while on a busy machine. */
const TIMEOUT_MS = 30_000;

let seed: number;
beforeEach(() => {
  seed = 20261026;
});

/** A whole number from 0 up to but not including `max`, the same ones on every run. */
const below = (max: number) => (seed = (seed * 48271) % 2147483647) % max;
const oneIn = (n: number) => below(n) === 0;
const items = (code: string, max: number): Item[] =>
  Array.from({ length: below(3) }, (_, index) => item(`${code}_${index}`, below(max)));

function randomInput(frequency = oneIn(3) ? ('fortnightly' as const) : ('monthly' as const)) {
  const period = frequency === 'monthly' ? OCTOBER : FORTNIGHT;
  const days = eachDay(period.from, period.to);
  // Two to four different edges. The stretches between them are the segments.
  const edges = [...new Set([0, 1, 2, 3].map(() => below(days.length + 1)))].sort((a, b) => a - b);
  const segments = edges.slice(1).map((end, index): Segment => {
    const from = days[edges[index]!]!;
    const shared = {
      from,
      to: addDays(period.from, end),
      overtimeEligible: oneIn(2),
      overtimeMinutes: oneIn(2) ? below(900) : 0,
      restDayMinutes: oneIn(4) ? below(600) : 0,
    };
    return oneIn(2)
      ? salaried(below(200_000_00), shared)
      : hourly(below(90_00), {
          ...shared,
          regularMinutes: below(2400),
          paidLeaveMinutes: oneIn(4) ? below(960) : 0,
        });
  });
  return monthly(segments, {
    frequency,
    period,
    levyCategory: (['A', 'B', 'C'] as const)[below(3)]!,
    pensionRateBps: below(1501),
    publicHolidays: oneIn(2) ? [{ day: '2026-10-12', weeklyMinutes: below(2401) }] : [],
    oneOffs: oneIn(3) ? [item('BONUS', below(9_000_00) - 4_500_00)] : [],
    preTaxBenefits: items('HEALTH', 400_00),
    postTaxBenefits: items('GYM', 900_00),
    arrearsInMinor: oneIn(2) ? below(600_00) : 0,
  });
}

const sum = (amounts: readonly Item[]) =>
  amounts.reduce((total, { amountMinor }) => total + amountMinor, 0);
const of = (payslip: Payslip, kind: string) => payslip.lines.filter((line) => line.kind === kind);
const collected = (payslip: Payslip) => sum(payslip.lines.filter(({ code }) => code === 'ARREARS'));

it(
  'holds for every payslip',
  () => {
    const seen = { nothingLeft: 0, belowZero: 0, collected: 0 };
    for (let run = 0; run < PAYSLIPS; run += 1) {
      const input = randomInput();
      const payslip = calculatePayslip(input);
      const deductions = of(payslip, 'deduction');

      expect(payslip.netMinor).toBeGreaterThanOrEqual(0);
      expect(payslip.taxableMinor).toBeGreaterThanOrEqual(0);
      expect(payslip.grossMinor).toBe(sum(of(payslip, 'earning')));
      expect(payslip.netMinor).toBe(Math.max(0, payslip.grossMinor) - sum(deductions));
      expect(
        payslip.lines.filter(({ kind, amountMinor }) => kind !== 'earning' && amountMinor <= 0),
      ).toEqual([]);

      // Every unit that was owed, or that was to be taken, is either taken or still owed.
      const benefits = [...input.preTaxBenefits, ...input.postTaxBenefits];
      const codes = new Set(['ARREARS', ...benefits.map(({ code }) => code)]);
      const missing = Math.max(0, -payslip.grossMinor);
      expect(sum(deductions.filter(({ code }) => codes.has(code))) + payslip.arrearsOutMinor).toBe(
        input.arrearsInMinor + sum(benefits) + missing,
      );

      if (payslip.netMinor === 0) seen.nothingLeft += 1;
      if (missing > 0) seen.belowZero += 1;
      if (collected(payslip) > 0) seen.collected += 1;
    }
    // The random input has to reach the cases that matter.
    expect(Math.min(...Object.values(seen))).toBeGreaterThan(100);
  },
  TIMEOUT_MS,
);

it(
  'leaves people with what they would have if the period had been right the first time',
  () => {
    const position = (payslip: Payslip) => payslip.netMinor - payslip.arrearsOutMinor;
    const seen = { addedToArrears: 0, cleared: 0, paidBack: 0 };

    for (let run = 0; run < PERIODS; run += 1) {
      const first = randomInput();
      const regular = calculatePayslip(first);
      const again = (input: PayslipInput) =>
        calculatePayslip({ ...input, arrearsInMinor: collected(regular) });

      const older = first.arrearsInMinor - collected(regular);
      const corrections: Payslip[] = [];
      let owed = regular.arrearsOutMinor - older;
      let paidLater = 0;

      for (let round = 0; round < 3; round += 1) {
        // Regular payslips that come later collect some of the arrears.
        const later = oneIn(3) ? owed : below(owed + 1);
        owed -= later;
        paidLater += later;

        const today = { ...randomInput(first.frequency), arrearsInMinor: first.arrearsInMinor };
        const correct = () =>
          calculateCorrection({ regular, corrections, arrearsOwedMinor: owed }, again(today));
        const correction = correct();
        corrections.push(correction);
        const payslips = [regular, ...corrections];
        if (correction.arrearsOutMinor > owed) seen.addedToArrears += 1;
        if (correction.arrearsOutMinor < owed) seen.cleared += 1;
        if (correction.netMinor > 0 && collected(correction) < 0) seen.paidBack += 1;
        owed = correction.arrearsOutMinor;

        expect(correction.netMinor).toBeGreaterThanOrEqual(0);
        expect(owed).toBeGreaterThanOrEqual(0);
        // No correction pays someone who still owes for the same period.
        expect(Math.min(correction.netMinor, owed)).toBe(0);
        expect(correction.netMinor).toBe(correction.grossMinor - sum(of(correction, 'deduction')));
        expect(sum(payslips.flatMap((each) => of(each, 'earning')))).toBe(
          calculatePayslip(today).grossMinor,
        );

        const received = payslips.reduce((total, { netMinor }) => total + netMinor, 0) - paidLater;
        expect(received - older - owed).toBe(position(calculatePayslip(today)));

        expect(correct()).toMatchObject({ netMinor: 0, arrearsOutMinor: owed, lines: [] });
      }
    }
    expect(Math.min(...Object.values(seen))).toBeGreaterThan(50);
  },
  TIMEOUT_MS,
);
