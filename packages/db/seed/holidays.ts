import { toDate } from '@crewledger/dates';
import type { PrismaClient } from '../src';

const YEARS = [2024, 2025, 2026, 2027];

const everyYear = (monthAndDay: string, name: string) =>
  YEARS.map((year) => ({ day: `${year}-${monthAndDay}`, name }));
const on = (name: string, ...days: string[]) => days.map((day) => ({ day, name }));

/**
 * Two invented places with invented holidays. Some move and some fall on a weekend, like
 * real ones do.
 */
const calendars = {
  Norvale: [
    ...everyYear('01-01', 'First Day'),
    // The first Monday of May.
    ...on('Lantern Monday', '2024-05-06', '2025-05-05', '2026-05-04', '2027-05-03'),
    ...everyYear('06-21', 'Midsummer'),
    // The last Monday of September.
    ...on('Harvest Monday', '2024-09-30', '2025-09-29', '2026-09-28', '2027-09-27'),
    ...everyYear('12-24', 'Candle Eve'),
    ...everyYear('12-25', 'Candle Day'),
  ],
  Eastmere: [
    ...everyYear('01-01', 'First Day'),
    ...everyYear('03-14', 'Tide Day'),
    ...everyYear('07-02', 'Founders Day'),
    // The first Monday of October.
    ...on('Orchard Monday', '2024-10-07', '2025-10-06', '2026-10-05', '2027-10-04'),
    ...everyYear('12-31', 'Last Day'),
  ],
};

/** Adds the calendars that every company may use, and returns their IDs. */
export async function seedHolidayCalendars(prisma: PrismaClient) {
  const add = async (name: keyof typeof calendars) => {
    const { id } = await prisma.holidayCalendar.create({ data: { name } });
    await prisma.publicHoliday.createMany({
      data: calendars[name].map((holiday) => ({
        calendarId: id,
        day: toDate(holiday.day),
        name: holiday.name,
      })),
    });
    return id;
  };
  return { norvale: await add('Norvale'), eastmere: await add('Eastmere') };
}
