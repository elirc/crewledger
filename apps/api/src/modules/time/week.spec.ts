import { daysOn, weekOf } from './week';

// 26 October 2026 is a Monday.
const MONDAY = 1;
const WEDNESDAY = 3;
const SUNDAY = 7;

describe('weekOf', () => {
  it.each([
    ['2026-10-25', MONDAY, '2026-10-19', '2026-10-26'],
    ['2026-10-26', MONDAY, '2026-10-26', '2026-11-02'],
    ['2026-11-01', MONDAY, '2026-10-26', '2026-11-02'],
    ['2026-10-24', SUNDAY, '2026-10-18', '2026-10-25'],
    ['2026-10-25', SUNDAY, '2026-10-25', '2026-11-01'],
    ['2026-10-27', WEDNESDAY, '2026-10-21', '2026-10-28'],
    ['2026-10-28', WEDNESDAY, '2026-10-28', '2026-11-04'],
  ])('%s with weeks that start on day %i is in the week from %s', (day, startsOn, from, to) => {
    expect(weekOf(day, startsOn, [])).toEqual({ from, to });
  });

  it('goes over the end of a year', () => {
    expect(weekOf('2027-01-01', MONDAY, [])).toEqual({ from: '2026-12-28', to: '2027-01-04' });
  });

  it('starts after a week that exists already', () => {
    const existing = [{ from: '2026-10-26', to: '2026-11-02' }];
    // The weeks start on Wednesday now, so 2 and 3 November are left over.
    expect(weekOf('2026-11-02', WEDNESDAY, existing)).toEqual({
      from: '2026-11-02',
      to: '2026-11-04',
    });
    expect(weekOf('2026-11-03', WEDNESDAY, existing).from).toBe('2026-11-02');
    expect(weekOf('2026-11-04', WEDNESDAY, existing)).toEqual({
      from: '2026-11-04',
      to: '2026-11-11',
    });
  });

  it('ends before a week that exists already', () => {
    const existing = [
      { from: '2026-10-12', to: '2026-10-19' },
      { from: '2026-10-26', to: '2026-11-02' },
    ];
    // Weeks from Sunday on: the 18th is taken, and from the 26th on as well.
    expect(weekOf('2026-10-21', SUNDAY, existing)).toEqual({
      from: '2026-10-19',
      to: '2026-10-25',
    });
    expect(weekOf('2026-10-25', SUNDAY, existing)).toEqual({
      from: '2026-10-25',
      to: '2026-10-26',
    });
  });

  it('leaves out weeks that only touch it', () => {
    const existing = [
      { from: '2026-10-19', to: '2026-10-26' },
      { from: '2026-11-02', to: '2026-11-09' },
    ];
    expect(weekOf('2026-10-28', MONDAY, existing)).toEqual({
      from: '2026-10-26',
      to: '2026-11-02',
    });
  });
});

describe('daysOn', () => {
  it('finds the days of a week by their number, with 7 for Sunday', () => {
    const week = { from: '2026-10-26', to: '2026-11-02' };
    expect(daysOn([6, 7], week)).toEqual(['2026-10-31', '2026-11-01']);
    expect(daysOn([1], week)).toEqual(['2026-10-26']);
    expect(daysOn([], week)).toEqual([]);
  });

  it('leaves out weekdays that a short week does not have', () => {
    expect(daysOn([3, 7], { from: '2026-11-02', to: '2026-11-05' })).toEqual(['2026-11-04']);
  });
});
