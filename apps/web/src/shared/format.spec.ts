import { formatDay, lastDay } from './dates';
import { formatMoney } from './money';

describe('days', () => {
  it('are written with the name of the month, and stay the same day everywhere', () => {
    expect(formatDay('2026-10-05')).toBe('5 Oct 2026');
    expect(formatDay('2028-02-29')).toBe('29 Feb 2028');
    expect(formatDay('2027-01-01')).toBe('1 Jan 2027');
  });

  it('end the day before the first one that something is over', () => {
    expect(formatDay(lastDay('2027-01-01'))).toBe('31 Dec 2026');
  });
});

describe('amounts', () => {
  it('come in minor units and leave with their currency', () => {
    expect(formatMoney({ amountMinor: 325_050, currency: 'USD' })).toBe('$3,250.50');
    expect(formatMoney({ amountMinor: -1, currency: 'USD' })).toBe('-$0.01');
  });
});
