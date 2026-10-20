import { afterWorkingHours } from './working-hours';

// 19 October 2026 is a Monday.
describe('working hours', () => {
  const after = (start: string, hours: number, timeZone = 'Etc/UTC') =>
    afterWorkingHours(new Date(start), hours, timeZone, new Set(['2026-12-25'])).toISOString();

  it.each([
    ['during the day', '2026-10-19T10:15:00Z', 2, '2026-10-19T12:15:00.000Z'],
    ['until closing time', '2026-10-19T09:00:00Z', 8, '2026-10-19T17:00:00.000Z'],
    ['into the next day', '2026-10-19T16:00:00Z', 3, '2026-10-20T11:00:00.000Z'],
    ['from before opening time', '2026-10-19T05:00:00Z', 1, '2026-10-19T10:00:00.000Z'],
    ['from the evening', '2026-10-19T21:00:00Z', 1, '2026-10-20T10:00:00.000Z'],
    ['across a weekend', '2026-10-16T15:00:00Z', 8, '2026-10-19T15:00:00.000Z'],
    ['from a Saturday', '2026-10-17T12:00:00Z', 1, '2026-10-19T10:00:00.000Z'],
    ['for three whole days', '2026-10-19T09:00:00Z', 24, '2026-10-21T17:00:00.000Z'],
  ])('count %s', (_, start, hours, end) => expect(after(start, hours)).toBe(end));

  it('leave out public holidays', () => {
    // Thursday afternoon, with a holiday on Friday.
    expect(after('2026-12-24T15:00:00Z', 4)).toBe('2026-12-28T11:00:00.000Z');
  });

  it('are those of the company', () => {
    // 9:00 in Kolkata is 3:30 UTC.
    expect(after('2026-10-19T00:00:00Z', 1, 'Asia/Kolkata')).toBe('2026-10-19T04:30:00.000Z');
    // Sunday evening in UTC is Monday morning in Auckland, which is 13 hours ahead.
    expect(after('2026-10-18T20:00:00Z', 1, 'Pacific/Auckland')).toBe('2026-10-18T21:00:00.000Z');
  });

  it('keep to the wall clock when the clocks change', () => {
    // Friday 16:00 in Chicago is 21:00 UTC. On Monday, 10:00 there is 16:00 UTC.
    expect(after('2026-10-30T21:00:00Z', 2, 'America/Chicago')).toBe('2026-11-02T16:00:00.000Z');
    // Friday 16:00 in Oslo is 15:00 UTC. On Monday, 10:00 there is 8:00 UTC.
    expect(after('2027-03-26T15:00:00Z', 2, 'Europe/Oslo')).toBe('2027-03-29T08:00:00.000Z');
  });
});
