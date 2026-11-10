import { addDays, contains, intersect, toDay, type Day, type DayRange } from '@crewledger/dates';

/** How long somebody new can choose without a window, counted from the first day of work. */
const NEW_HIRE_DAYS = 30;

export interface Window {
  opensOn: Day;
  closesOn: Day;
  startsOn: Day;
}

/** What someone can do about their benefits on a day. */
export interface Choosing {
  /** The first day that the choice counts for. */
  startsOn: Day;
  /** The first day on which it is too late. */
  closesOn: Day;
}

/**
 * Null when nothing can be chosen today. A choice is never about a day that is over. Being new
 * comes before an open window, because someone new does not have to wait until its choices start.
 */
export function choosingOn(
  today: Day,
  employment: DayRange,
  windows: readonly Window[],
): Choosing | null {
  const settledIn = addDays(employment.from, NEW_HIRE_DAYS);
  if (today < settledIn) {
    return { startsOn: later(today, employment.from), closesOn: settledIn };
  }
  const open = windows.find(({ opensOn, closesOn }) =>
    contains({ from: opensOn, to: closesOn }, today),
  );
  return open ? { startsOn: open.startsOn, closesOn: open.closesOn } : null;
}

interface Choice<Plan> {
  effectiveFrom: Date;
  effectiveTo: Date | null;
  plan: Plan;
}

/**
 * The days on which someone really is in a plan. Pass the current rows, oldest first.
 *
 * A row says what the person chose. It goes on after their last day at work and after the end of
 * the plan, so that both can still move, or be taken back, without anybody choosing again. That
 * makes this the only way to read a row that gives the right days.
 */
export function enrolledDays<Plan extends { id: string; activeFrom: Date; activeTo: Date | null }>(
  choices: readonly Choice<Plan>[],
  employment: DayRange,
): (DayRange & { plan: Plan })[] {
  const stretches: (DayRange & { plan: Plan })[] = [];
  for (const { effectiveFrom, effectiveTo, plan } of choices) {
    const chosen = range(effectiveFrom, effectiveTo);
    const offered = intersect(chosen, range(plan.activeFrom, plan.activeTo));
    const days = offered && intersect(offered, employment);
    if (!days) continue;
    // Someone who left a plan and thought better of it was never out of it.
    const before = stretches.findIndex(
      ({ plan: { id }, to }) => id === plan.id && to === days.from,
    );
    if (before === -1) stretches.push({ plan, ...days });
    else stretches[before] = { ...stretches[before]!, to: days.to };
  }
  return stretches;
}

export const later = (one: Day, other: Day): Day => (one > other ? one : other);

const range = (from: Date, to: Date | null): DayRange => ({
  from: toDay(from),
  to: to && toDay(to),
});
