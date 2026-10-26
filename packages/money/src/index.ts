/** An exact amount: an integer count of the currency's smallest unit. See ADR 4. */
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

/**
 * A fraction of minor units as a whole number. Exactly half goes away from zero, so a refund
 * mirrors the charge. Multiply everything first: this is the one place where anything is lost.
 */
export function divideRounded(numerator: bigint, denominator: bigint): number {
  if (denominator <= 0n) throw new RangeError('the denominator must be above zero');
  const half = numerator < 0n ? -denominator : denominator;
  const result = Number((2n * numerator + half) / (2n * denominator));
  if (!Number.isSafeInteger(result)) throw new RangeError('the result is too large to be exact');
  return result;
}

/** A share of an amount, in basis points, rounded half away from zero. */
export function applyBps(a: Money, bps: number): Money {
  assertInteger(bps, 'bps');
  return money(divideRounded(BigInt(a.amountMinor) * BigInt(bps), BPS), a.currency);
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
