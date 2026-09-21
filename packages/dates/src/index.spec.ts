import {
  addDays,
  contains,
  daysBetween,
  intersect,
  isDay,
  overlaps,
  todayIn,
  workingDays,
} from '.';

describe('days', () => {
  it('rejects days that do not exist', () => {
    expect(isDay('2026-02-28')).toBe(true);
    expect(isDay('2026-02-30')).toBe(false);
    expect(isDay('2026-2-3')).toBe(false);
  });

  it('crosses months, years and leap days', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(daysBetween('2026-03-01', '2026-02-01')).toBe(-28);
  });

  it('knows that today depends on where you are', () => {
    const now = new Date('2026-10-01T02:30:00Z');
    expect(todayIn('America/Chicago', now)).toBe('2026-09-30');
    expect(todayIn('Asia/Tokyo', now)).toBe('2026-10-01');
  });
});

describe('ranges', () => {
  it('includes the first day and not the last', () => {
    const range = { from: '2026-07-01', to: '2026-08-01' };
    expect(contains(range, '2026-06-30')).toBe(false);
    expect(contains(range, '2026-07-01')).toBe(true);
    expect(contains(range, '2026-07-31')).toBe(true);
    expect(contains(range, '2026-08-01')).toBe(false);
  });

  it('treats ranges that only touch as separate', () => {
    const first = { from: '2026-01-01', to: '2026-02-01' };
    expect(overlaps(first, { from: '2026-02-01', to: null })).toBe(false);
    expect(overlaps(first, { from: '2026-01-31', to: null })).toBe(true);
  });

  it('intersects open and closed ranges', () => {
    const open = { from: '2026-10-15', to: null };
    expect(intersect(open, { from: '2026-10-01', to: '2026-11-01' })).toEqual({
      from: '2026-10-15',
      to: '2026-11-01',
    });
    expect(intersect(open, { from: '2026-01-01', to: null })).toEqual(open);
  });
});

describe('workingDays', () => {
  it.each([
    ['2026-10-01', '2026-11-01', 22],
    ['2026-10-01', '2026-10-15', 10],
    ['2026-10-03', '2026-10-05', 0],
    ['2026-10-05', '2026-10-19', 10],
    ['2026-10-05', '2026-10-05', 0],
  ])('counts Monday to Friday from %s to %s', (from, to, expected) => {
    expect(workingDays(from, to)).toBe(expected);
  });
});
