import { format, type Money } from '@crewledger/money';

/** For amounts as the API sends them. Never calculate with the result. See ADR 4. */
export const formatMoney = (amount: Money): string => format(amount);

/**
 * What someone typed, in minor units, or null when it is not an amount. The digits are put next
 * to each other, because a fraction of a dollar has no exact number in between.
 */
export function parseMoney(text: string): number | null {
  const [, whole, cents = ''] =
    /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/.exec(text.trim()) ?? [];
  return whole === undefined ? null : Number(whole.replaceAll(',', '') + cents.padEnd(2, '0'));
}
