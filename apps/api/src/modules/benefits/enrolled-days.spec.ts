import { toDate, type Day } from '@crewledger/dates';
import { choosingOn, enrolledDays } from './enrolled-days';

describe('choosing', () => {
  const window = { opensOn: '2026-11-09', closesOn: '2026-11-21', startsOn: '2027-01-01' };
  const since = (from: Day) => ({ from, to: null });
  const windowOnly = { startsOn: '2027-01-01', closesOn: '2026-11-21' };

  it.each<[string, Day, Day, ReturnType<typeof choosingOn>]>([
    ['the day before a window opens', '2026-11-08', '2024-01-01', null],
    ['the day it opens', '2026-11-09', '2024-01-01', windowOnly],
    ['the last day it is open', '2026-11-20', '2024-01-01', windowOnly],
    ['the day it closes', '2026-11-21', '2024-01-01', null],
    // Thirty days from 12 October on end with 10 November.
    [
      'the 30th day of someone new',
      '2026-11-10',
      '2026-10-12',
      { startsOn: '2026-11-10', closesOn: '2026-11-11' },
    ],
    ['the 31st day of someone new', '2026-11-11', '2026-10-12', windowOnly],
    [
      'a day before someone starts',
      '2026-11-10',
      '2026-12-01',
      { startsOn: '2026-12-01', closesOn: '2026-12-31' },
    ],
  ])('on %s', (_day, today, firstDay, expected) => {
    expect(choosingOn(today, since(firstDay), [window])).toEqual(expected);
  });
});

describe('enrolled days', () => {
  const plan = (id: string, activeFrom: Day, activeTo: Day | null) => ({
    id,
    activeFrom: toDate(activeFrom),
    activeTo: activeTo === null ? null : toDate(activeTo),
  });
  const health = plan('health', '2026-01-01', null);
  const row = (of: typeof health, from: Day, to: Day | null) => ({
    plan: of,
    effectiveFrom: toDate(from),
    effectiveTo: to === null ? null : toDate(to),
  });
  const always = { from: '2024-01-01', to: null };
  const daysOf = (...args: Parameters<typeof enrolledDays<typeof health>>) =>
    enrolledDays(...args).map((days) => [days.plan.id, days.from, days.to]);

  it('stop with the choice, the plan or the employment, whichever is first', () => {
    const gym = plan('gym', '2026-01-01', '2026-07-01');
    const rows = [row(health, '2026-02-01', '2026-10-01'), row(gym, '2026-03-01', null)];
    expect(daysOf(rows, always)).toEqual([
      ['health', '2026-02-01', '2026-10-01'],
      ['gym', '2026-03-01', '2026-07-01'],
    ]);
    expect(daysOf(rows, { ...always, to: '2026-05-15' })).toEqual([
      ['health', '2026-02-01', '2026-05-15'],
      ['gym', '2026-03-01', '2026-05-15'],
    ]);
  });

  it('are none for a choice that would start on or after the last day', () => {
    const rows = [row(health, '2026-05-15', null)];
    expect(daysOf(rows, { ...always, to: '2026-05-15' })).toEqual([]);
  });

  it('go on when someone left and came back on the same day, and not after a gap', () => {
    const rows = [
      row(health, '2026-01-01', '2026-03-01'),
      row(plan('gym', '2026-01-01', null), '2026-02-01', '2026-03-01'),
      row(health, '2026-03-01', '2026-04-01'),
      row(health, '2026-04-02', null),
    ];
    expect(daysOf(rows, always)).toEqual([
      ['health', '2026-01-01', '2026-04-01'],
      ['gym', '2026-02-01', '2026-03-01'],
      ['health', '2026-04-02', null],
    ]);
  });
});
