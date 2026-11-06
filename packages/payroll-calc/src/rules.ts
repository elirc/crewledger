import type { Day } from '@crewledger/dates';

export type Frequency = 'monthly' | 'fortnightly';
export type LevyCategory = 'A' | 'B' | 'C';

export interface Band {
  /** Yearly pay above this belongs to the next band. The last band has no limit. */
  readonly upToMinor: number | null;
  readonly rateBps: number;
}

export interface Scheme {
  readonly name: string;
  /** Periods that start on this day or later use these rules. */
  readonly validFrom: Day;
  readonly periodsPerYear: Readonly<Record<Frequency, number>>;
  /** Turns a yearly salary into an hourly rate. */
  readonly hoursPerYear: number;
  readonly overtimeBps: number;
  readonly restDayBps: number;
  /** Ceilings are for a whole year. */
  readonly pension: {
    readonly ceilingMinor: number;
    readonly defaultBps: number;
    readonly maxBps: number;
    readonly employerMaxBps: number;
  };
  readonly solidarity: {
    readonly ceilingMinor: number;
    readonly employeeBps: number;
    readonly employerBps: number;
  };
  readonly incomeLevy: Readonly<Record<LevyCategory, readonly Band[]>>;
}

const UPPER_BANDS: readonly Band[] = [
  { upToMinor: 42_000_00, rateBps: 1800 },
  { upToMinor: 96_000_00, rateBps: 2900 },
  { upToMinor: null, rateBps: 3800 },
];

/**
 * The numbers of docs/payroll/specification.md, oldest first. When a rule changes, add a
 * scheme with its own first day. Editing one would change what past periods are worth, and
 * with that every correction to them.
 *
 * A scheme with a lower highest pension rate needs more than that. People have chosen their rate
 * without an end, and the calculator refuses one that is too high from the first day on.
 */
export const SCHEMES: readonly Scheme[] = [
  {
    name: 'Common Payroll Scheme',
    validFrom: '2020-01-01',
    periodsPerYear: { monthly: 12, fortnightly: 26 },
    hoursPerYear: 2080,
    overtimeBps: 15_000,
    restDayBps: 20_000,
    pension: { ceilingMinor: 90_000_00, defaultBps: 500, maxBps: 1500, employerMaxBps: 400 },
    solidarity: { ceilingMinor: 72_000_00, employeeBps: 350, employerBps: 525 },
    incomeLevy: {
      A: [{ upToMinor: 12_000_00, rateBps: 0 }, ...UPPER_BANDS],
      B: [{ upToMinor: 15_000_00, rateBps: 0 }, ...UPPER_BANDS],
      C: UPPER_BANDS,
    },
  },
];

/** The rules for a period, chosen by its first day. */
export function schemeFor(day: Day): Scheme {
  const scheme = SCHEMES.findLast(({ validFrom }) => validFrom <= day);
  if (!scheme) throw new RangeError(`no payroll scheme covers ${day}`);
  return scheme;
}
