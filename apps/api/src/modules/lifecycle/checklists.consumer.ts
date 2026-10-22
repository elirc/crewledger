import {
  checklistTemplateTaskSchema,
  type ChecklistKind,
  type ChecklistTemplateTask,
} from '@crewledger/contracts';
import { addDays, toDate, toDay } from '@crewledger/dates';
import type { Db } from '@crewledger/db';
import { EventConsumer, OnEvent, type DomainEvent } from '../../platform/events';
import { PrismaService } from '../../platform/prisma.service';
import { PeopleService } from '../people';
import { builtInTemplates } from './built-in-templates';

const templateSchema = checklistTemplateTaskSchema.array();

type EmploymentEvent = DomainEvent<
  'employee.hired' | 'employee.terminated' | 'employee.termination_undone'
>;

/** Makes a checklist when someone joins or leaves, and takes it back when they stay after all. */
@EventConsumer('lifecycle')
export class ChecklistsConsumer {
  constructor(
    private readonly prisma: PrismaService,
    private readonly people: PeopleService,
  ) {}

  @OnEvent('employee.hired')
  async joins(event: DomainEvent<'employee.hired'>): Promise<void> {
    await this.prepare('onboarding', event);
  }

  @OnEvent('employee.terminated', 'employee.termination_undone')
  async leaves(
    event: DomainEvent<'employee.terminated' | 'employee.termination_undone'>,
  ): Promise<void> {
    await this.prepare('offboarding', event);
  }

  /**
   * An event can arrive twice, also at the same moment, and a retry can arrive after a newer
   * event. So this does not trust the event to say what happened. It looks at the dates of the
   * employee, and makes the checklist fit those.
   */
  private async prepare(
    kind: ChecklistKind,
    { id: eventId, companyId, payload }: EmploymentEvent,
  ): Promise<void> {
    if (companyId === null) throw new Error(`event ${eventId} has no company`);
    const { employeeId } = payload;

    await this.prisma.transaction(async (tx) => {
      // This locks the employee, so a second delivery waits here until the first one is done.
      const employment = await this.people.employment(tx, companyId, employeeId);
      const dayZero = kind === 'onboarding' ? employment.from : employment.to;

      const existing = await tx.checklist.findUnique({
        where: { companyId_employeeId_kind: { companyId, employeeId, kind } },
      });
      if (existing) {
        if (toDay(existing.dayZero) === dayZero) return;
        await tx.checklistTask.deleteMany({ where: { companyId, checklistId: existing.id } });
        await tx.checklist.delete({
          where: { companyId_id: { companyId, id: existing.id } },
        });
      }
      if (dayZero === null) return;

      const tasks = await templateFor(tx, companyId, kind);
      if (tasks.length === 0) return;
      const checklist = await tx.checklist.create({
        data: { companyId, employeeId, kind, dayZero: toDate(dayZero) },
      });
      await tx.checklistTask.createMany({
        data: tasks.map(({ title, assignee, dayOffset }, position) => ({
          companyId,
          checklistId: checklist.id,
          position,
          title,
          assignee,
          dueOn: toDate(addDays(dayZero, dayOffset)),
        })),
      });
    });
  }
}

async function templateFor(
  db: Db,
  companyId: string,
  kind: ChecklistKind,
): Promise<ChecklistTemplateTask[]> {
  const own = await db.checklistTemplate.findUnique({
    where: { companyId_kind: { companyId, kind } },
  });
  return own ? templateSchema.parse(own.tasks) : builtInTemplates[kind];
}
