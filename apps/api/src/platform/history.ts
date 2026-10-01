import { toDate, type Day } from '@crewledger/dates';

// The OR sits inside an AND, so that it survives being spread next to an OR of your own.
// Two of these in one object still replace each other. Write `AND: [first, second]` for that.

/** The rows of a dated table that apply on a day, as a condition for a query. See ADR 3. */
export const inForceOn = (day: Day) => ({
  supersededAt: null,
  effectiveFrom: { lte: toDate(day) },
  AND: [{ OR: [{ effectiveTo: null }, { effectiveTo: { gt: toDate(day) } }] }],
});

/** The people who are employed on a day. */
export const employedOn = (day: Day) => ({
  startDate: { lte: toDate(day) },
  AND: [{ OR: [{ endDate: null }, { endDate: { gt: toDate(day) } }] }],
});
