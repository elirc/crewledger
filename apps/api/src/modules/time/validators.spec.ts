import { BadRequestException } from '@nestjs/common';
import {
  parseListQuery,
  parseSaveTimesheet,
  parseSubmitTimesheet,
  parseWeekParams,
} from './validators';

const ID = '0197a5b0-0000-7000-8000-00000000abcd';
const entry = (rest: object = {}) => ({
  day: '2026-10-26',
  minutes: 480,
  kind: 'work',
  note: null,
  ...rest,
});

describe('parseListQuery', () => {
  it('has a first page of 25 when nothing is asked for', () => {
    expect(parseListQuery({})).toEqual({ page: 1, pageSize: 25 });
  });

  it('reads numbers, a status and an ID', () => {
    const query = { page: '3', pageSize: '100', status: 'submitted', employeeId: ID.toUpperCase() };
    expect(parseListQuery(query)).toEqual({
      page: 3,
      pageSize: 100,
      status: 'submitted',
      employeeId: ID,
    });
  });

  it.each([
    { page: '0' },
    { page: '-1' },
    { page: '1.5' },
    { page: '' },
    { page: ['1', '2'] },
    { pageSize: '101' },
    { status: 'late' },
    { employeeId: 'petra' },
    { cursor: 'x' },
  ])('refuses %j', (query) => {
    expect(() => parseListQuery(query)).toThrow(BadRequestException);
  });
});

describe('parseWeekParams', () => {
  it('reads who and which day', () => {
    expect(parseWeekParams({ employeeId: ID, week: '2026-10-28' })).toEqual({
      employeeId: ID,
      day: '2026-10-28',
    });
  });

  it.each(['2026-02-30', '2026-W44', '26-10-28', '0000-01-01', '9999-12-31', undefined])(
    'refuses the day %s',
    (week) => {
      expect(() => parseWeekParams({ employeeId: ID, week })).toThrow(BadRequestException);
    },
  );
});

describe('parseSaveTimesheet', () => {
  it('reads entries and tidies up their notes', () => {
    const { day, minutes, kind } = entry();
    const body = { version: 0, entries: [entry({ note: ' Stocktaking ' }), entry({ note: ' ' })] };
    expect(parseSaveTimesheet(body)).toEqual({
      version: 0,
      entries: [entry({ note: 'Stocktaking' }), entry({ note: null })],
    });
    expect(parseSaveTimesheet({ version: 0, entries: [{ day, minutes, kind }] })).toEqual({
      version: 0,
      entries: [entry()],
    });
    expect(parseSaveTimesheet({ version: 0, entries: [] })).toEqual({ version: 0, entries: [] });
  });

  it('allows a day of 24 hours and not a minute more, however it is divided', () => {
    const split = (minutes: number) => ({
      version: 0,
      entries: [
        entry({ minutes: 1_000 }),
        entry({ day: '2026-10-27', minutes: 1_440 }),
        entry({ minutes, kind: 'rest_day' }),
      ],
    });
    expect(parseSaveTimesheet(split(440)).entries).toHaveLength(3);
    expect(() => parseSaveTimesheet(split(441))).toThrow('2026-10-26 has more than 24 hours');
  });

  it.each([
    [undefined],
    [null],
    [[]],
    [{}],
    [{ entries: [] }],
    [{ version: '1', entries: [] }],
    [{ version: -1, entries: [] }],
    [{ version: 0, entries: {} }],
    [{ version: 0, entries: [null] }],
    [{ version: 0, entries: [], status: 'approved' }],
    [{ version: 0, entries: [entry({ minutes: 0 })] }],
    [{ version: 0, entries: [entry({ minutes: -60 })] }],
    [{ version: 0, entries: [entry({ minutes: 7.5 })] }],
    [{ version: 0, entries: [entry({ minutes: '480' })] }],
    [{ version: 0, entries: [entry({ minutes: 1_441 })] }],
    [{ version: 0, entries: [entry({ kind: 'overtime' })] }],
    [{ version: 0, entries: [entry({ day: '2026-10-32' })] }],
    [{ version: 0, entries: [entry({ note: 5 })] }],
    [{ version: 0, entries: [entry({ note: 'x'.repeat(501) })] }],
    [{ version: 0, entries: [entry({ rate: 200 })] }],
    [{ version: 0, entries: Array.from({ length: 101 }, () => entry({ minutes: 1 })) }],
  ])('refuses %j', (body) => {
    expect(() => parseSaveTimesheet(body)).toThrow(BadRequestException);
  });
});

describe('parseSubmitTimesheet', () => {
  it('needs the version of the week, and nothing else', () => {
    expect(parseSubmitTimesheet({ version: 3 })).toEqual({ version: 3 });
    for (const body of [undefined, {}, { version: 0.5 }, { version: 3, status: 'approved' }]) {
      expect(() => parseSubmitTimesheet(body)).toThrow(BadRequestException);
    }
  });
});
