import { toDate, type Day } from '@crewledger/dates';

/** The rows of a dated table that apply on a day, as a condition for a query. See ADR 3. */
export const inForceOn = (day: Day) => ({
  supersededAt: null,
  effectiveFrom: { lte: toDate(day) },
  OR: [{ effectiveTo: null }, { effectiveTo: { gt: toDate(day) } }],
});

/** The people who are employed on a day. */
export const employedOn = (day: Day) => ({
  startDate: { lte: toDate(day) },
  OR: [{ endDate: null }, { endDate: { gt: toDate(day) } }],
});
