import { add, allocate, applyBps, divideRounded, format, money, multiply, subtract, sum } from '.';

describe('money', () => {
  it('refuses fractions of a minor unit', () => {
    expect(() => money(19.99)).toThrow(RangeError);
  });

  it('refuses to mix currencies', () => {
    expect(() => add(money(1, 'USD'), money(1, 'EUR'))).toThrow(/USD and EUR/);
    expect(() => subtract(money(1, 'USD'), money(1, 'EUR'))).toThrow(RangeError);
  });

  it('adds, multiplies and sums', () => {
    expect(multiply(money(1999), 3)).toEqual(money(5997));
    expect(sum([money(10), money(20), money(12)])).toEqual(money(42));
    expect(sum([])).toEqual(money(0));
  });

  it.each([
    [1000, 825, 83], // 82.5 rounds up
    [999, 825, 82], // 82.4175
    [-1000, 825, -83], // a refund mirrors the charge
    [0, 825, 0],
  ])('takes %i at %i bps as %i', (amount, bps, expected) => {
    expect(applyBps(money(amount), bps)).toEqual(money(expected));
  });
});

describe('divideRounded', () => {
  it.each([
    [7n, 2n, 4],
    [-7n, 2n, -4],
    [10n, 3n, 3],
    [11n, 3n, 4],
    [-1n, 3n, 0],
    [0n, 3n, 0],
  ])('rounds %s / %s to %s', (numerator, denominator, expected) => {
    expect(divideRounded(numerator, denominator)).toBe(expected);
  });

  it('is exact where floating point is not', () => {
    // Just below a half. As a number, the numerator is already rounded up to the half.
    expect(divideRounded(9_007_199_254_740_995n, 18_014_398_509_481_992n)).toBe(0);
    expect(divideRounded(9_007_199_254_740_996n, 18_014_398_509_481_992n)).toBe(1);
  });

  it('refuses what it cannot answer exactly', () => {
    expect(() => divideRounded(1n, 0n)).toThrow(RangeError);
    expect(() => divideRounded(2n ** 60n, 1n)).toThrow(RangeError);
  });
});

describe('allocate', () => {
  it('gives leftover units to the largest remainders', () => {
    expect(allocate(money(100), [1, 1, 1]).map((m) => m.amountMinor)).toEqual([34, 33, 33]);
    expect(allocate(money(10), [1, 2, 4]).map((m) => m.amountMinor)).toEqual([1, 3, 6]);
  });

  it('handles negative totals and zero weights', () => {
    expect(allocate(money(-100), [1, 1, 1]).map((m) => m.amountMinor)).toEqual([-34, -33, -33]);
    expect(allocate(money(5), [0, 1]).map((m) => m.amountMinor)).toEqual([0, 5]);
    expect(() => allocate(money(5), [0, 0])).toThrow(RangeError);
  });

  it('never loses or invents a unit', () => {
    let seed = 42;
    const next = (max: number) => (seed = (seed * 48271) % 2147483647) % max;
    for (let run = 0; run < 500; run += 1) {
      const total = next(1_000_000);
      const weights = Array.from({ length: 1 + next(8) }, () => 1 + next(50_000));
      const parts = allocate(money(total), weights);
      expect(sum(parts)).toEqual(money(total));
    }
  });
});

describe('format', () => {
  it('uses the number of decimals the currency has', () => {
    expect(format(money(1999))).toBe('$19.99');
    expect(format(money(1999, 'JPY'))).toBe('¥1,999');
  });
});
