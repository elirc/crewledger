/** An exact amount: an integer count of the currency's smallest unit. See ADR 2. */
export interface Money {
  readonly amountMinor: number;
  readonly currency: string;
}

const BPS = 10_000n;

function assertInteger(value: number, what: string): void {
  if (!Number.isSafeInteger(value))
    throw new RangeError(`${what} must be an integer, got ${value}`);
}

export function money(amountMinor: number, currency = 'USD'): Money {
  assertInteger(amountMinor, 'amountMinor');
  if (!/^[A-Z]{3}$/.test(currency)) throw new RangeError(`unknown currency ${currency}`);
  return { amountMinor, currency };
}

export const zero = (currency = 'USD'): Money => money(0, currency);

function sameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) {
    throw new RangeError(`cannot combine ${a.currency} and ${b.currency}`);
  }
}

export function add(a: Money, b: Money): Money {
  sameCurrency(a, b);
  return money(a.amountMinor + b.amountMinor, a.currency);
}

export function subtract(a: Money, b: Money): Money {
  sameCurrency(a, b);
  return money(a.amountMinor - b.amountMinor, a.currency);
}

export function sum(items: readonly Money[], currency = 'USD'): Money {
  return items.reduce(add, zero(items[0]?.currency ?? currency));
}

export function multiply(a: Money, quantity: number): Money {
  assertInteger(quantity, 'quantity');
  return money(a.amountMinor * quantity, a.currency);
}

/** A share of an amount, in basis points, rounded half away from zero. */
export function applyBps(a: Money, bps: number): Money {
  assertInteger(bps, 'bps');
  const scaled = BigInt(a.amountMinor) * BigInt(bps);
  const half = scaled < 0n ? -BPS / 2n : BPS / 2n;
  return money(Number((scaled + half) / BPS), a.currency);
}

/**
 * Splits an amount in proportion to the weights. The parts always add up to the
 * whole: leftover units go to the largest remainders, and earlier parts win ties.
 */
export function allocate(total: Money, weights: readonly number[]): Money[] {
  if (weights.length === 0) throw new RangeError('allocate needs at least one weight');
  weights.forEach((w) => {
    assertInteger(w, 'weight');
    if (w < 0) throw new RangeError('weights must not be negative');
  });
  const weightSum = weights.reduce((acc, w) => acc + BigInt(w), 0n);
  if (weightSum === 0n) {
    if (total.amountMinor === 0) return weights.map(() => zero(total.currency));
    throw new RangeError('cannot allocate an amount across zero weights');
  }

  const sign = total.amountMinor < 0 ? -1 : 1;
  const amount = BigInt(Math.abs(total.amountMinor));
  const parts = weights.map((w, index) => {
    const exact = amount * BigInt(w);
    return { index, units: exact / weightSum, remainder: exact % weightSum };
  });
  let left = amount - parts.reduce((acc, p) => acc + p.units, 0n);
  const byRemainder = [...parts].sort((a, b) =>
    a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1,
  );
  for (const part of byRemainder) {
    if (left === 0n) break;
    part.units += 1n;
    left -= 1n;
  }
  // `|| 0` turns -0 into 0, which matters to deep equality in tests and JSON diffs.
  return parts.map((p) => money(sign * Number(p.units) || 0, total.currency));
}

export function format(a: Money, locale = 'en-US'): string {
  const formatter = new Intl.NumberFormat(locale, { style: 'currency', currency: a.currency });
  const digits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
  return formatter.format(a.amountMinor / 10 ** digits);
}
