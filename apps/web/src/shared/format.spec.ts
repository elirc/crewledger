import {
  dayAfter,
  formatDay,
  formatMoment,
  isWholeDay,
  lastDay,
  startOfDay,
  withDaysWritten,
} from './dates';
import { formatHours, hoursToType, parseHours } from './hours';
import { formatMoney, parseMoney } from './money';
import { formatSize } from './size';

describe('days', () => {
  it('are written with the name of the month, and stay the same day everywhere', () => {
    expect(formatDay('2026-10-05')).toBe('5 Oct 2026');
    expect(formatDay('2028-02-29')).toBe('29 Feb 2028');
    expect(formatDay('2027-01-01')).toBe('1 Jan 2027');
  });

  it('are written like that inside a text of the API too', () => {
    expect(withDaysWritten('Time off, 2026-10-19 to 2026-10-23')).toBe(
      'Time off, 19 Oct 2026 to 23 Oct 2026',
    );
    expect(withDaysWritten('Order 12026-10-190')).toBe('Order 12026-10-190');
  });

  it('end the day before the first one that something is over', () => {
    expect(formatDay(lastDay('2027-01-01'))).toBe('31 Dec 2026');
    expect(dayAfter('2026-12-31')).toBe('2027-01-01');
    expect(dayAfter('2028-02-28')).toBe('2028-02-29');
  });

  it.each(['', '0002-12-31', '20266-12-31'])('are not made up from %j', (text) => {
    expect(isWholeDay(text)).toBe(false);
    expect(dayAfter(text)).toBe(text);
  });
});

describe('moments', () => {
  it('are told by the clock of the company, which can still be on the day before', () => {
    expect(formatMoment('2026-10-05T15:15:00.000Z', 'America/Chicago')).toBe('5 Oct 2026, 10:15');
    expect(formatMoment('2026-10-05T03:00:00.000Z', 'America/Chicago')).toBe('4 Oct 2026, 22:00');
    // The clocks went back the day before.
    expect(formatMoment('2026-11-02T15:15:00.000Z', 'America/Chicago')).toBe('2 Nov 2026, 09:15');
  });

  it.each([
    ['2026-10-14', 'America/Chicago', '2026-10-14T05:00:00.000Z'],
    ['2026-10-14', 'UTC', '2026-10-14T00:00:00.000Z'],
    ['2026-10-14', 'Asia/Kolkata', '2026-10-13T18:30:00.000Z'],
    // The days on which the clocks change, and the ones after.
    ['2026-11-01', 'America/Chicago', '2026-11-01T05:00:00.000Z'],
    ['2026-11-02', 'America/Chicago', '2026-11-02T06:00:00.000Z'],
    ['2026-03-08', 'America/Chicago', '2026-03-08T06:00:00.000Z'],
    ['2026-03-09', 'America/Chicago', '2026-03-09T05:00:00.000Z'],
    // Here midnight in UTC is already after the change.
    ['2026-10-04', 'Australia/Sydney', '2026-10-03T14:00:00.000Z'],
  ])('begin %s in %s at %s', (day, timeZone, moment) => {
    expect(startOfDay(day, timeZone)).toBe(moment);
  });
});

describe('amounts', () => {
  it('come in minor units and leave with their currency', () => {
    expect(formatMoney({ amountMinor: 325_050, currency: 'USD' })).toBe('$3,250.50');
    expect(formatMoney({ amountMinor: -1, currency: 'USD' })).toBe('-$0.01');
  });

  it('are read without calculating with a fraction', () => {
    expect(parseMoney('42000')).toBe(4_200_000);
    expect(parseMoney(' 42,000.50 ')).toBe(4_200_050);
    expect(parseMoney('19.5')).toBe(1_950);
    // 1.15 * 100 is 114.99999999999999.
    expect(parseMoney('1.15')).toBe(115);
    expect(parseMoney('0.07')).toBe(7);
  });

  it.each(['', 'a lot', '-5', '1.234', '42.000,00', '4,2000', '1e6'])(
    'are not guessed from %j',
    (text) => expect(parseMoney(text)).toBeNull(),
  );
});

describe('sizes of files', () => {
  it('are rounded up, so that a small file is not empty', () => {
    expect(formatSize(12)).toBe('1 KB');
    expect(formatSize(184_320)).toBe('185 KB');
    expect(formatSize(2_340_000)).toBe('2.4 MB');
  });
});

describe('hours', () => {
  it('are written with minutes, and without a fraction', () => {
    expect(formatHours(2400)).toBe('40 h');
    expect(formatHours(2250)).toBe('37 h 30 min');
    expect(formatHours(45)).toBe('45 min');
    expect(formatHours(0)).toBe('0 h');
    expect(formatHours(-90)).toBe('-1 h 30 min');
  });

  it('are read with a point, a comma or a colon', () => {
    expect(parseHours('37.5')).toBe(2250);
    expect(parseHours('7,25')).toBe(435);
    expect(parseHours(' 7:05 ')).toBe(425);
    expect(parseHours('8')).toBe(480);
    // 0.1 hours is 6 minutes, and 0.01 is less than one.
    expect(parseHours('0.1')).toBe(6);
    expect(parseHours('0.01')).toBe(1);
  });

  it.each(['', 'eight', '-8', '7:60', '7.123', '8 h'])('are not guessed from %j', (text) =>
    expect(parseHours(text)).toBeNull(),
  );

  it('are the same after someone opened and saved them', () => {
    for (let minutes = 0; minutes <= 600; minutes += 1) {
      expect(parseHours(hoursToType(minutes))).toBe(minutes);
    }
  });
});
