import { z } from 'zod';
import { daySchema, idSchema, pageQuerySchema } from './common';

const nameSchema = z.string().trim().min(1, 'Enter a name').max(120, 'Use at most 120 characters');

/**
 * Region and city. Intl also takes an offset such as "+01:00", which would be wrong for half
 * the year in most places. "Etc/GMT+5" is one as well, and means five hours behind UTC, not
 * ahead. The API checks that the database knows the name too.
 */
export const timeZoneSchema = z
  .string()
  .max(64)
  .refine(isTimeZone, 'Choose a time zone such as Europe/Oslo');

/** Two decimal places only, see D10 in the decisions log. */
export const currencySchema = z
  .string()
  .refine(isSupportedCurrency, 'Choose a currency with two decimal places, such as USD');

/** 1 is Monday and 7 is Sunday, as in ISO 8601. */
export const weekStartsOnSchema = z.number().int().min(1).max(7);

export const companySchema = z.object({
  id: idSchema,
  /** The short name in links. */
  slug: z.string(),
  name: z.string(),
  timeZone: z.string(),
  currency: z.string().length(3),
  weekStartsOn: weekStartsOnSchema,
});
export type CompanyDetails = z.infer<typeof companySchema>;

export const updateCompanySchema = z
  .strictObject({
    name: nameSchema,
    timeZone: timeZoneSchema,
    weekStartsOn: weekStartsOnSchema,
  })
  .partial();
export type UpdateCompany = z.infer<typeof updateCompanySchema>;

/** Every name that a company can have. `Intl` in a browser leaves out valid ones. */
export interface TimeZoneList {
  items: string[];
}

/** What a system administrator sees: the company and how big it is, never who works there. */
export const platformCompanySchema = z.object({
  id: idSchema,
  slug: z.string(),
  name: z.string(),
  timeZone: z.string(),
  currency: z.string().length(3),
  status: z.enum(['active', 'suspended']),
  createdAt: z.iso.datetime(),
  /** Employed on the company's current day. */
  employeeCount: z.number().int(),
  /** Accounts that are not disabled. */
  userCount: z.number().int(),
});
export type PlatformCompany = z.infer<typeof platformCompanySchema>;

export const platformCompanyQuerySchema = z.strictObject({
  ...pageQuerySchema.shape,
  cursor: idSchema.optional(),
});
export type PlatformCompanyQuery = z.infer<typeof platformCompanyQuerySchema>;

export const createCompanySchema = z.strictObject({
  slug: z
    .string()
    .min(2, 'Use at least 2 characters')
    .max(40, 'Use at most 40 characters')
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use lowercase letters, digits and single hyphens'),
  name: nameSchema,
  timeZone: timeZoneSchema,
  currency: currencySchema,
  /** The first company admin, who signs in after a password reset. */
  admin: z.strictObject({
    email: z.email('Enter an email address').max(254, 'This email address is too long'),
    displayName: nameSchema,
  }),
});
export type CreateCompany = z.infer<typeof createCompanySchema>;

export const holidaySchema = z.object({ day: daySchema, name: z.string() });
export type Holiday = z.infer<typeof holidaySchema>;

/** The days in [from, to), so the last day of a year is asked for with 1 January. */
export const holidayQuerySchema = z
  .strictObject({ from: daySchema, to: daySchema })
  .refine(({ from, to }) => from < to, { path: ['to'], message: 'Choose a day after the start' });
export type HolidayQuery = z.infer<typeof holidayQuerySchema>;

export const holidayCalendarSchema = z.object({
  id: idSchema,
  name: z.string(),
  /** Used by several companies, so none of them can change it. */
  shared: z.boolean(),
});
export type HolidayCalendarSummary = z.infer<typeof holidayCalendarSchema>;

/**
 * The calendar a company uses from a day on, until its next choice. Null is no calendar, and
 * no public holidays.
 *
 * Making a choice removes every choice for the same or a later day, also one that has already
 * started. A screen should show which ones before it sends this.
 */
export const calendarChoiceSchema = z.strictObject({
  calendarId: idSchema.nullable(),
  from: daySchema,
});
export type CalendarChoice = z.infer<typeof calendarChoiceSchema>;

export interface HolidayCalendarList {
  items: HolidayCalendarSummary[];
  /** Oldest first. The last one may start in the future. */
  choices: CalendarChoice[];
}

export const createHolidayCalendarSchema = z.strictObject({
  name: nameSchema,
  /**
   * Start with the days of another calendar instead of an empty one. It is a copy: days that
   * are added to the original later do not follow.
   */
  copyFromId: idSchema.optional(),
});
export type CreateHolidayCalendar = z.infer<typeof createHolidayCalendarSchema>;

export const addHolidaySchema = z.strictObject({ day: daySchema, name: nameSchema });
export type AddHoliday = z.infer<typeof addHolidaySchema>;

function isTimeZone(value: string): boolean {
  if (value.startsWith('Etc/')) return value === 'Etc/UTC';
  if (!/^[A-Z][\w+-]*(\/[\w+-]+)+$/.test(value)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function isSupportedCurrency(value: string): boolean {
  if (!Intl.supportedValuesOf('currency').includes(value)) return false;
  const format = new Intl.NumberFormat('en', { style: 'currency', currency: value });
  return format.resolvedOptions().maximumFractionDigits === 2;
}
