import {
  addDays,
  contains,
  intersect,
  overlaps,
  toDay,
  type Day,
  type DayRange,
} from '@crewledger/dates';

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

interface Plan {
  id: string;
  activeFrom: Date;
  activeTo: Date | null;
}

interface Choice<P> {
  effectiveFrom: Date;
  effectiveTo: Date | null;
  plan: P;
}

/**
 * The days on which someone really is in a plan. Pass the current rows, oldest first.
 *
 * A row says what the person chose. It goes on after their last day at work and after the end of
 * the plan, so that both can still move, or be taken back, without anybody choosing again. That
 * makes this the only way to read a row that gives the right days.
 */
export function enrolledDays<P extends Plan>(
  choices: readonly Choice<P>[],
  employment: DayRange,
): (DayRange & { plan: P })[] {
  const stretches: (DayRange & { plan: P })[] = [];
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

/**
 * Whether a later end of a plan would put someone into two plans of one kind who is not in both
 * until then. They chose one of them for the time without the other, and would pay for both. Pass
 * their current rows for plans of that kind, oldest first, and the days that the plan would get.
 */
export function wouldAddSecond(
  choices: readonly Choice<Plan>[],
  planId: string,
  added: DayRange,
): boolean {
  const dayBefore = addDays(added.from, -1);
  const stretches = enrolledDays(choices, { from: '0001-01-01', to: null });
  const isIn = stretches.some(
    ({ plan, ...days }) => plan.id === planId && contains(days, dayBefore),
  );
  const others = stretches.filter(
    ({ plan, ...days }) => plan.id !== planId && !(isIn && contains(days, dayBefore)),
  );
  return choices.some(({ plan, effectiveFrom, effectiveTo }) => {
    const more = plan.id === planId && intersect(range(effectiveFrom, effectiveTo), added);
    return more && others.some((other) => overlaps(more, other));
  });
}

export const later = (one: Day, other: Day): Day => (one > other ? one : other);

const range = (from: Date, to: Date | null): DayRange => ({
  from: toDay(from),
  to: to && toDay(to),
});
