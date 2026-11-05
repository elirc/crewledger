import { addDays, toDate, todayIn, weekday, type Day } from '@crewledger/dates';
import type { PrismaClient, Timesheet } from '../src';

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
      const sheet = await prisma.timesheet.create({
        data: {
          companyId,
          employeeId,
          weekStart: toDate(from),
          weekEnd: toDate(addDays(from, 7)),
          version: 1,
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
      if (weeksAgo > 1) await approve(prisma, sheet, from);
    }
  }
}

/** The way it would have gone: sent on the Monday after, and approved by the manager a day later. */
async function approve(
  prisma: PrismaClient,
  { id, companyId, employeeId }: Pick<Timesheet, 'id' | 'companyId' | 'employeeId'>,
  from: Day,
) {
  const { managerId } = await prisma.managerAssignment.findFirstOrThrow({
    where: { companyId, employeeId },
  });
  const [person, manager] = await Promise.all(
    [employeeId, managerId].map((who) =>
      prisma.user.findFirstOrThrow({ where: { companyId, employeeId: who } }),
    ),
  );
  const submittedAt = noon(addDays(from, 7));
  const decidedAt = noon(addDays(from, 8));
  const request = await prisma.approvalRequest.create({
    data: {
      companyId,
      subjectType: 'timesheet',
      subjectId: id,
      aboutEmployeeId: employeeId,
      requestedBy: person!.id,
      summary: `Timesheet of ${person!.displayName}, ${from} to ${addDays(from, 6)}`,
      link: `/timesheets/${employeeId}/${from}`,
      status: 'approved',
      createdAt: submittedAt,
      completedAt: decidedAt,
      steps: {
        create: {
          position: 1,
          kind: 'line_manager',
          status: 'approved',
          assigneeId: manager!.id,
          activatedAt: submittedAt,
          decidedAt,
          decidedBy: manager!.id,
        },
      },
    },
  });
  await prisma.timesheet.update({
    where: { id },
    data: { status: 'approved', submittedAt, decidedAt, approvalRequestId: request.id },
  });
}

const noon = (day: Day) => new Date(`${day}T12:00:00Z`);
