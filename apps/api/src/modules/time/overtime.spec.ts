import type { TimeEntryKind } from '@crewledger/contracts';
import { splitWeek, type DayMinutes } from './overtime';

const HOUR = 60;
const RULES = { weeklyThresholdMinutes: 40 * HOUR, dailyMinimumMinutes: 0 };

// Monday 26 October to Sunday 1 November 2026.
const DAYS = {
  mon: '2026-10-26',
  tue: '2026-10-27',
  wed: '2026-10-28',
  thu: '2026-10-29',
  fri: '2026-10-30',
  sat: '2026-10-31',
  sun: '2026-11-01',
};
type Weekday = keyof typeof DAYS;

const entry = (day: Weekday, minutes: number, kind: TimeEntryKind = 'work') => ({
  day: DAYS[day],
  minutes,
  kind,
});
/** Eight hours a day from Monday on. */
const fullDays = (...days: Weekday[]) => days.map((day) => entry(day, 8 * HOUR));
/** Regular, overtime and rest-day minutes of one day. */
const on = (split: DayMinutes[], day: Weekday) => {
  const found = split.find((one) => one.day === DAYS[day]);
  return found && [found.regularMinutes, found.overtimeMinutes, found.restDayMinutes];
};

describe('splitWeek', () => {
  it('has no overtime in a week of exactly 40 hours', () => {
    const split = splitWeek(fullDays('mon', 'tue', 'wed', 'thu', 'fri'), RULES);
    expect(split).toHaveLength(5);
    for (const { regularMinutes, overtimeMinutes, restDayMinutes } of split) {
      expect([regularMinutes, overtimeMinutes, restDayMinutes]).toEqual([480, 0, 0]);
    }
  });

  it('counts the first minute after that', () => {
    const split = splitWeek([...fullDays('mon', 'tue', 'wed', 'thu'), entry('fri', 481)], RULES);
    expect(on(split, 'fri')).toEqual([480, 1, 0]);
  });

  it('gives the overtime to the day on which the threshold is passed, and to the days after', () => {
    // 10 hours a day: 30 by Wednesday, and the 40th hour is the last one of Thursday.
    const split = splitWeek(
      [
        entry('mon', 600),
        entry('tue', 600),
        entry('wed', 600),
        entry('thu', 630),
        entry('fri', 600),
        entry('sat', 90),
      ],
      RULES,
    );
    expect(on(split, 'mon')).toEqual([600, 0, 0]);
    expect(on(split, 'wed')).toEqual([600, 0, 0]);
    expect(on(split, 'thu')).toEqual([600, 30, 0]);
    expect(on(split, 'fri')).toEqual([0, 600, 0]);
    expect(on(split, 'sat')).toEqual([0, 90, 0]);
  });

  it('does not see a long day as overtime when the week is short', () => {
    const split = splitWeek([entry('mon', 14 * HOUR), entry('thu', 14 * HOUR)], RULES);
    expect(split.map(({ overtimeMinutes }) => overtimeMinutes)).toEqual([0, 0]);
  });

  it('keeps rest-day work apart, and does not count it towards the 40 hours', () => {
    const split = splitWeek(
      [
        entry('sat', 4 * HOUR, 'rest_day'),
        ...fullDays('mon', 'tue', 'wed', 'thu'),
        entry('fri', 9 * HOUR),
        entry('sun', 90, 'rest_day'),
      ],
      RULES,
    );
    expect(on(split, 'fri')).toEqual([480, 60, 0]);
    expect(on(split, 'sat')).toEqual([0, 0, 240]);
    expect(on(split, 'sun')).toEqual([0, 0, 90]);

    // The company starts its weeks on Saturday, so the rest day comes first.
    const early = splitWeek(
      [
        { day: '2026-10-24', minutes: 600, kind: 'rest_day' },
        ...fullDays('mon', 'tue', 'wed', 'thu', 'fri'),
      ],
      RULES,
    );
    expect(early.reduce((sum, { overtimeMinutes }) => sum + overtimeMinutes, 0)).toBe(0);
  });

  it('can have both kinds of time on one day', () => {
    const split = splitWeek(
      [
        ...fullDays('mon', 'tue', 'wed', 'thu', 'fri'),
        entry('sat', 120),
        entry('sat', 45, 'rest_day'),
      ],
      RULES,
    );
    expect(on(split, 'sat')).toEqual([0, 120, 45]);
  });

  it('adds up several entries of a day', () => {
    const split = splitWeek(
      [...fullDays('mon', 'tue', 'wed', 'thu'), entry('fri', 300), entry('fri', 240)],
      RULES,
    );
    expect(split).toHaveLength(5);
    expect(on(split, 'fri')).toEqual([480, 60, 0]);
  });

  it('works for a company with other hours', () => {
    const rules = { weeklyThresholdMinutes: 37.5 * HOUR, dailyMinimumMinutes: 0 };
    // 2,250 minutes: 1,920 until Thursday leaves 330 for Friday.
    const split = splitWeek(fullDays('mon', 'tue', 'wed', 'thu', 'fri'), rules);
    expect(on(split, 'thu')).toEqual([480, 0, 0]);
    expect(on(split, 'fri')).toEqual([330, 150, 0]);
    const always = { weeklyThresholdMinutes: 0, dailyMinimumMinutes: 0 };
    expect(on(splitWeek(fullDays('mon'), always), 'mon')).toEqual([0, 480, 0]);
  });

  describe('with a daily minimum of 15 minutes', () => {
    const rules = { ...RULES, dailyMinimumMinutes: 15 };
    const until = fullDays('mon', 'tue', 'wed', 'thu');

    it('pays less than that as regular time', () => {
      expect(on(splitWeek([...until, entry('fri', 494)], rules), 'fri')).toEqual([494, 0, 0]);
    });

    it('counts all of it from 15 minutes on', () => {
      expect(on(splitWeek([...until, entry('fri', 495)], rules), 'fri')).toEqual([480, 15, 0]);
      expect(on(splitWeek([...until, entry('fri', 500)], rules), 'fri')).toEqual([480, 20, 0]);
    });

    it('looks at each day alone', () => {
      const split = splitWeek([...until, entry('fri', 490), entry('sat', 10)], rules);
      expect(on(split, 'fri')).toEqual([490, 0, 0]);
      expect(on(split, 'sat')).toEqual([10, 0, 0]);
      // Friday used up the threshold, although its own 10 minutes were too few.
      const more = splitWeek([...until, entry('fri', 490), entry('sat', 15)], rules);
      expect(on(more, 'sat')).toEqual([0, 15, 0]);
    });

    it('does not touch rest-day work', () => {
      expect(on(splitWeek([entry('sun', 5, 'rest_day')], rules), 'sun')).toEqual([0, 0, 5]);
    });
  });

  it('never loses a minute, and an earlier day never depends on a later one', () => {
    const kinds: TimeEntryKind[] = ['work', 'work', 'work', 'rest_day'];
    let seed = 20_261_104;
    const random = (max: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % max;
    };
    const names = Object.keys(DAYS) as Weekday[];
    for (let round = 0; round < 300; round += 1) {
      const entries = Array.from({ length: 1 + random(12) }, () =>
        entry(names[random(7)]!, 1 + random(700), kinds[random(4)]),
      );
      const rules = {
        weeklyThresholdMinutes: random(3_000),
        dailyMinimumMinutes: random(4) * 10,
      };
      const split = splitWeek(entries, rules);
      for (const { day, regularMinutes, overtimeMinutes, restDayMinutes } of split) {
        const total = entries
          .filter((one) => one.day === day)
          .reduce((sum, { minutes }) => sum + minutes, 0);
        expect(regularMinutes + overtimeMinutes + restDayMinutes).toBe(total);
      }
      const untilWednesday = entries.filter(({ day }) => day <= DAYS.wed);
      expect(splitWeek(untilWednesday, rules)).toEqual(split.filter(({ day }) => day <= DAYS.wed));
    }
  });

  it('gives nothing for an empty week', () => {
    expect(splitWeek([], RULES)).toEqual([]);
  });
});
