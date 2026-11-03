import { addDays, toDate, todayIn, weekday, type Day } from '@crewledger/dates';
import type { PrismaClient } from '../src';

const SHIFT = 8 * 60;

/**
 * Four weeks for people who work in shifts. Three have been approved. Last week is a draft, so
 * that there is something to submit.
 */
export async function seedTime(
  prisma: PrismaClient,
  companyId: string,
  timeZone: string,
  employeeIds: string[],
) {
  const today = todayIn(timeZone);
  const thisMonday = addDays(today, -((weekday(today) + 6) % 7));
  for (const employeeId of employeeIds) {
    for (const weeksAgo of [4, 3, 2, 1]) {
      const from = addDays(thisMonday, -7 * weeksAgo);
      const approved = weeksAgo > 1;
      await prisma.timesheet.create({
        data: {
          companyId,
          employeeId,
          weekStart: toDate(from),
          weekEnd: toDate(addDays(from, 7)),
          status: approved ? 'approved' : 'draft',
          submittedAt: approved ? noon(addDays(from, 7)) : null,
          decidedAt: approved ? noon(addDays(from, 8)) : null,
          entries: {
            create: [0, 1, 2, 3, 4].map((index) => ({
              day: toDate(addDays(from, index)),
              // Thursdays are long, because of the deliveries on Friday.
              minutes: index === 3 ? SHIFT + 90 : SHIFT,
              kind: 'work' as const,
              note: index === 3 ? 'Loading for Friday' : null,
            })),
          },
        },
      });
    }
  }
}

const noon = (day: Day) => new Date(`${day}T12:00:00Z`);
