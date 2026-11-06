export type TimesheetStatus = 'draft' | 'submitted' | 'approved' | 'rejected';

/** `rest_day` is for work on a day off, which is paid at its own rate. */
export type TimeEntryKind = 'work' | 'rest_day';

export interface TimeEntry {
  /** YYYY-MM-DD. */
  day: string;
  minutes: number;
  kind: TimeEntryKind;
  note: string | null;
}

export interface TimesheetSummary {
  id: string;
  employee: { id: string; name: string };
  /** The first day of the week. */
  from: string;
  /**
   * The first day after the week. Do not add seven days yourself: a week can be shorter after
   * the company has changed the day on which its weeks start.
   */
  to: string;
  status: TimesheetStatus;
  totalMinutes: number;
  submittedAt: string | null;
}

/**
 * One week of one person. In `/api/app/timesheets/:employeeId/:week` any day of the week will
 * do, so `to` leads to the next week and the day before `from` to the previous one.
 */
export interface TimesheetDetails extends Omit<TimesheetSummary, 'id'> {
  /** Null for a week in which nothing has been saved yet. */
  id: string | null;
  /** Goes up with every save. Send it back, so that nobody overwrites what they have not seen. */
  version: number;
  /** In the order of the days. */
  entries: TimeEntry[];
  /**
   * The days of this week that can have entries of the kind `rest_day`. Someone whose normal
   * shift is on such a day enters it as `work`.
   */
  restDays: string[];
}

/** Takes the place of everything that was in the week. Only drafts can be saved. */
export interface SaveTimesheet {
  /** Of the week that you changed. When someone has saved it since, the answer is a 409. */
  version: number;
  entries: TimeEntry[];
}

/** Possible from the last day of the week on. For someone's last week here, at any time. */
export interface SubmitTimesheet {
  version: number;
}

export interface TimesheetQuery {
  /** Counted from 1, which is also what you get without it. */
  page: number;
  /** 25 without it, 100 at most. */
  pageSize: number;
  status?: TimesheetStatus;
  employeeId?: string;
}

/** The latest week first. */
export interface TimesheetList {
  data: TimesheetSummary[];
  /** On all pages together. */
  total: number;
  page: number;
}

/** How a company counts overtime. */
export interface OvertimePolicy {
  /**
   * The weeks that start on this day or later follow these rules. Null for the rules that every
   * company has until it chooses its own.
   */
  from: string | null;
  /** What someone works in a week before the rest is overtime. At least 600, which is 10 hours. */
  weeklyThresholdMinutes: number;
  /** Overtime of less than this on a day is regular time. From this on, all of it counts. */
  dailyMinimumMinutes: number;
  /** Days on which work can be `rest_day`. 1 is Monday and 7 is Sunday. */
  restDays: number[];
}

/** `from` has to be after today, so that no week that exists changes. */
export interface SaveOvertimePolicy extends OvertimePolicy {
  from: string;
}

export interface OvertimePolicies {
  /** For weeks that start today. */
  current: OvertimePolicy;
  /** What will take its place, the next one first. */
  planned: OvertimePolicy[];
}
