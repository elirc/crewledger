import { format, type Money } from '@crewledger/money';

/** For amounts as the API sends them. Never calculate with the result. See ADR 4. */
export const formatMoney = (amount: Money): string => format(amount);
