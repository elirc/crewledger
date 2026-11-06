import { BadRequestException } from '@nestjs/common';
import type {
  SaveOvertimePolicy,
  SaveTimesheet,
  SubmitTimesheet,
  TimeEntry,
  TimeEntryKind,
  TimesheetQuery,
  TimesheetStatus,
} from '@crewledger/contracts';
import { isDay, type Day } from '@crewledger/dates';

const STATUSES: readonly TimesheetStatus[] = ['draft', 'submitted', 'approved', 'rejected'];
const KINDS: readonly TimeEntryKind[] = ['work', 'rest_day'];
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const MINUTES_A_DAY = 24 * 60;
const DAYS_A_WEEK = 7;
/** Ten hours, so that nobody gets a week of overtime because an admin typed 40 and meant hours. */
const MIN_THRESHOLD = 600;
/** More than anyone needs for a week, and not enough to keep us busy. */
const MAX_ENTRIES = 100;
const MAX_NOTE = 500;

/** For `GET /timesheets`. */
export function parseListQuery(query: unknown): TimesheetQuery {
  const { page, pageSize, status, employeeId } = fieldsOf(query, 'The query', [
    'page',
    'pageSize',
    'status',
    'employeeId',
  ]);
  return {
    page: page === undefined ? 1 : parseCount(page, 'page', 100_000),
    pageSize: pageSize === undefined ? 25 : parseCount(pageSize, 'pageSize', 100),
    status: status === undefined ? undefined : parseOneOf(STATUSES, status, 'status'),
    employeeId: employeeId === undefined ? undefined : parseId(employeeId, 'employeeId'),
  };
}

/** For everything below `/timesheets/:employeeId/:week`. */
export function parseWeekParams(params: Record<string, unknown>): {
  employeeId: string;
  day: Day;
} {
  return {
    employeeId: parseId(params.employeeId, 'The employee'),
    day: parseDay(params.week, 'The week'),
  };
}

/** For `PUT /timesheets/:employeeId/:week`. */
export function parseSaveTimesheet(body: unknown): SaveTimesheet {
  const { version, entries } = fieldsOf(body, 'The body', ['version', 'entries']);
  if (!Array.isArray(entries)) refuse('entries must be a list');
  if (entries.length > MAX_ENTRIES) refuse(`Use at most ${MAX_ENTRIES} entries for a week`);
  const parsed = entries.map((entry, index) => parseEntry(entry, `Entry ${index + 1}`));

  const minutesOn = new Map<Day, number>();
  for (const { day, minutes } of parsed) {
    const total = (minutesOn.get(day) ?? 0) + minutes;
    if (total > MINUTES_A_DAY) refuse(`${day} has more than 24 hours`);
    minutesOn.set(day, total);
  }
  return { version: parseVersion(version), entries: parsed };
}

/** For `POST /timesheets/:employeeId/:week/submit`. */
export function parseSubmitTimesheet(body: unknown): SubmitTimesheet {
  const { version } = fieldsOf(body, 'The body', ['version']);
  return { version: parseVersion(version) };
}

/** For `PUT /overtime-policy`. */
export function parseOvertimePolicy(body: unknown): SaveOvertimePolicy {
  const { from, weeklyThresholdMinutes, dailyMinimumMinutes, restDays } = fieldsOf(
    body,
    'The body',
    ['from', 'weeklyThresholdMinutes', 'dailyMinimumMinutes', 'restDays'],
  );
  return {
    from: parseDay(from, 'from'),
    weeklyThresholdMinutes: parseMinutes(
      weeklyThresholdMinutes,
      'weeklyThresholdMinutes',
      MIN_THRESHOLD,
      DAYS_A_WEEK * MINUTES_A_DAY,
    ),
    dailyMinimumMinutes: parseMinutes(dailyMinimumMinutes, 'dailyMinimumMinutes', 0, MINUTES_A_DAY),
    restDays: parseWeekdays(restDays, 'restDays'),
  };
}

function parseEntry(value: unknown, name: string): TimeEntry {
  const { day, minutes, kind, note } = fieldsOf(value, name, ['day', 'minutes', 'kind', 'note']);
  return {
    day: parseDay(day, `${name}: day`),
    minutes: parseMinutes(minutes, `${name}: minutes`, 1, MINUTES_A_DAY),
    kind: parseOneOf(KINDS, kind, `${name}: kind`),
    note: parseNote(note, name),
  };
}

function parseVersion(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    refuse('version must be the one that came with the week');
  }
  return value;
}

function parseNote(value: unknown, name: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') refuse(`${name}: note must be text`);
  const note = value.trim();
  if (note.length > MAX_NOTE) refuse(`${name}: use at most ${MAX_NOTE} characters in a note`);
  return note === '' ? null : note;
}

function parseMinutes(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    refuse(`${name} must be a whole number from ${min} to ${max}`);
  }
  return value;
}

/** Numbers from 1 for Monday to 7 for Sunday, each of them once. */
function parseWeekdays(value: unknown, name: string): number[] {
  if (!Array.isArray(value)) refuse(`${name} must be a list`);
  const days = value.map((day) => parseMinutes(day, name, 1, DAYS_A_WEEK));
  if (new Set(days).size !== days.length) refuse(`${name} has a day twice`);
  return days.sort((a, b) => a - b);
}

/** In small letters, the way PostgreSQL writes them, because we compare IDs. */
function parseId(value: unknown, name: string): string {
  const id = typeof value === 'string' ? value.toLowerCase() : '';
  if (!ID.test(id)) refuse(`${name} must be an ID`);
  return id;
}

function parseDay(value: unknown, name: string): Day {
  if (typeof value !== 'string' || !isDay(value)) refuse(`${name} must be a day as YYYY-MM-DD`);
  if (value < '1900-01-01' || value >= '2100-01-01') refuse(`${name} is too far away`);
  return value;
}

/** A number from a query string. */
function parseCount(value: unknown, name: string, max: number): number {
  const count = typeof value === 'string' && /^\d{1,6}$/.test(value) ? Number(value) : 0;
  if (count < 1 || count > max) refuse(`${name} must be a whole number from 1 to ${max}`);
  return count;
}

function parseOneOf<T extends string>(allowed: readonly T[], value: unknown, name: string): T {
  const known = allowed.find((one) => one === value);
  if (known === undefined) refuse(`${name} must be one of ${allowed.join(', ')}`);
  return known;
}

function fieldsOf(value: unknown, name: string, known: string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    refuse(`${name} must be an object`);
  }
  const unknownField = Object.keys(value).find((key) => !known.includes(key));
  if (unknownField !== undefined) refuse(`${name} has an unknown field`);
  return value as Record<string, unknown>;
}

function refuse(message: string): never {
  throw new BadRequestException(message);
}
