import { assertCount, total, type Line, type LineKind, type Payslip } from './payslip';

/** What happened to one period so far. */
export interface AlreadyPaid {
  /** The payslip of the regular run, or null for someone whom that run missed. */
  readonly regular: Payslip | null;
  /** Every earlier correction of the period, oldest first. */
  readonly corrections: readonly Payslip[];
  /**
   * What the employee still owes today of the arrears that this period added. Arrears from
   * other periods do not belong here, because a correction leaves them alone.
   */
  readonly arrearsOwedMinor: number;
}

/**
 * The payslip that turns what was paid for a period into what should have been paid.
 *
 * `recalculated` is the whole period, calculated with what is known today. Its
 * `arrearsInMinor` has to be what the regular payslip collected then, because that stays
 * collected. The input of the regular run has all that was owed, so it cannot be reused as is.
 */
export function calculateCorrection(paid: AlreadyPaid, recalculated: Payslip): Payslip {
  const { regular, corrections, arrearsOwedMinor } = paid;
  const payslips = regular ? [regular, ...corrections] : corrections;
  const collected = total(regular?.lines.filter(({ code }) => code === 'ARREARS') ?? []);
  if (recalculated.arrearsInMinor !== collected) {
    throw new RangeError('the recalculation must start from the arrears that were collected');
  }
  assertCount('arrearsOwedMinor', arrearsOwedMinor);
  // Later payslips can only collect some of what the last payslip of this period left owing.
  const leftOwing =
    corrections.at(-1)?.arrearsOutMinor ?? (regular ? addedArrears(regular) + collected : 0);
  if (arrearsOwedMinor > leftOwing) {
    throw new RangeError('arrearsOwedMinor is more than this period left owing');
  }

  // Net pay alone does not say what is due. Someone whose deductions did not fit was paid
  // nothing and left owing, and may have paid that back in a later period.
  const due = worth(recalculated) - payslips.reduce((sum, payslip) => sum + worth(payslip), 0);
  // What is due first clears what this period left owing. Below zero, it adds to that.
  const cleared = Math.min(due, arrearsOwedMinor);
  const netMinor = due - cleared;

  const lines = differences(payslips, recalculated);
  const of = (kind: LineKind) => lines.filter((line) => line.kind === kind);
  const grossMinor = total(of('earning'));
  const arrears: Line = {
    kind: 'deduction',
    code: 'ARREARS',
    amountMinor: grossMinor - total(of('deduction')) - netMinor,
  };

  return {
    grossMinor,
    taxableMinor: payslips.reduce(
      (left, payslip) => left - payslip.taxableMinor,
      recalculated.taxableMinor,
    ),
    netMinor,
    arrearsInMinor: arrearsOwedMinor,
    arrearsOutMinor: arrearsOwedMinor - cleared,
    lines: [
      ...of('earning'),
      ...of('deduction'),
      ...(arrears.amountMinor === 0 ? [] : [arrears]),
      ...of('employer'),
    ],
  };
}

const addedArrears = (payslip: Payslip) => payslip.arrearsOutMinor - payslip.arrearsInMinor;

/** The money, less the debt that came with it. */
const worth = (payslip: Payslip) => payslip.netMinor - addedArrears(payslip);

/** Adds up each code, because the same pay can be cut into a different number of segments. */
function differences(paid: readonly Payslip[], recalculated: Payslip): Line[] {
  const byCode = new Map<string, Line>();
  const add = (payslip: Payslip, sign: 1 | -1) => {
    for (const { kind, code, amountMinor } of payslip.lines) {
      if (code === 'ARREARS') continue;
      const key = `${kind}:${code}`;
      const before = byCode.get(key)?.amountMinor ?? 0;
      byCode.set(key, { kind, code, amountMinor: before + sign * amountMinor });
    }
  };
  add(recalculated, 1);
  for (const payslip of paid) add(payslip, -1);
  return [...byCode.values()].filter(({ amountMinor }) => amountMinor !== 0);
}
