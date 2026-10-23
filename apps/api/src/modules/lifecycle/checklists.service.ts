import { Injectable } from '@nestjs/common';
import type {
  ChecklistAssignee,
  ChecklistDetails,
  ChecklistQuery,
  Page,
} from '@crewledger/contracts';
import { toDay } from '@crewledger/dates';
import type { Prisma } from '@crewledger/db';
import { AccessService } from '../../platform/access.service';
import type { UserActor } from '../../platform/actor';
import { Clock } from '../../platform/clock';
import { DirectoryService } from '../../platform/directory.service';
import { PrismaService } from '../../platform/prisma.service';
import { AppError } from '../../platform/problem';
import { AuditService } from '../audit';
import { PeopleService } from '../people';

const withTasks = { tasks: { orderBy: { position: 'asc' } } } as const;
type ChecklistRow = Prisma.ChecklistGetPayload<{ include: typeof withTasks }>;

/** The checklists of people who join or leave. ChecklistsConsumer makes them. */
@Injectable()
export class ChecklistsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly clock: Clock,
    private readonly directory: DirectoryService,
    private readonly audit: AuditService,
    private readonly people: PeopleService,
  ) {}

  /** Newest first. */
  async list(actor: UserActor, query: ChecklistQuery): Promise<Page<ChecklistDetails>> {
    const { box, cursor, limit } = query;
    // An account does not have to have an employee record. An empty list matches nobody, but
    // Prisma would leave out a condition that is undefined, and then "mine" would be everyone's.
    const self = actor.employeeId ? [actor.employeeId] : [];
    const conditions: Prisma.ChecklistWhereInput[] = [
      await this.readable(actor),
      { employeeId: box === 'mine' ? { in: self } : { notIn: self } },
    ];
    if (cursor) conditions.push({ id: { lt: await this.known(actor, cursor) } });

    const rows = await this.prisma.client.checklist.findMany({
      where: { AND: conditions },
      orderBy: { id: 'desc' },
      take: limit + 1,
      include: withTasks,
    });
    const page = rows.slice(0, limit);
    return {
      items: await this.describe(actor, page),
      nextCursor: rows.length > page.length ? page.at(-1)!.id : null,
    };
  }

  async ofEmployee(actor: UserActor, employeeId: string): Promise<ChecklistDetails[]> {
    await this.access.assert(actor, 'checklist.read', employeeId);
    const rows = await this.prisma.client.checklist.findMany({
      where: { AND: [await this.readable(actor), { employeeId }] },
      orderBy: { id: 'desc' },
      include: withTasks,
    });
    return this.describe(actor, rows);
  }

  complete(actor: UserActor, taskId: string): Promise<ChecklistDetails> {
    const change = { completedAt: this.clock.now(), completedBy: actor.userId };
    return this.change(actor, taskId, 'checklist_task.completed', { completedAt: null }, change);
  }

  reopen(actor: UserActor, taskId: string): Promise<ChecklistDetails> {
    const change = { completedAt: null, completedBy: null };
    const isDone = { completedAt: { not: null } };
    return this.change(actor, taskId, 'checklist_task.reopened', isDone, change);
  }

  /** Doing it twice is fine. The second time changes nothing, also not who did it and when. */
  private async change(
    actor: UserActor,
    taskId: string,
    action: string,
    from: Prisma.ChecklistTaskWhereInput,
    to: { completedAt: Date | null; completedBy: string | null },
  ): Promise<ChecklistDetails> {
    const { companyId } = actor;
    const task = await this.prisma.client.checklistTask.findFirst({
      where: { companyId, id: taskId },
      select: { id: true, title: true, assignee: true, checklistId: true, checklist: true },
    });
    if (!task) throw AppError.notFound('The task');
    const { employeeId, kind } = task.checklist;
    await this.access.assert(actor, 'checklist.update', employeeId);
    // Not a 403, because that would say that this person is leaving.
    const visible = await this.prisma.client.checklist.count({
      where: { AND: [await this.readable(actor), { id: task.checklistId }] },
    });
    if (visible === 0) throw AppError.notFound('The task');
    const mayTickOff = await this.rightsOver(actor, [employeeId]);
    if (!mayTickOff(employeeId, task.assignee)) {
      throw new AppError(403, 'not_your_task', 'Someone else has to tick off this task');
    }

    await this.prisma.transaction(async (tx) => {
      const { count } = await tx.checklistTask.updateMany({
        where: { AND: [{ companyId, id: task.id }, from] },
        data: to,
      });
      if (count === 0) return;
      const target = { type: 'checklist_task', id: task.id, companyId };
      // With the title, because the task itself is deleted when the last day changes. It comes from
      // the template and is the same for everyone, so it says nothing private about a person.
      const details = { employeeId, checklistId: task.checklistId, kind, title: task.title };
      await this.audit.record(tx, actor, action, target, details);
    });

    const row = await this.prisma.client.checklist.findUnique({
      where: { companyId_id: { companyId, id: task.checklistId } },
      include: withTasks,
    });
    // It goes away when someone stays after all, and that can happen while we are here.
    if (!row) throw AppError.notFound('The task');
    const [checklist] = await this.describe(actor, [row]);
    return checklist!;
  }

  /**
   * The checklists that the actor may know about. An offboarding checklist says that someone is
   * going to leave, and only people with `employee.read_private` may know that before it happens.
   */
  private async readable(actor: UserActor): Promise<Prisma.ChecklistWhereInput> {
    const [allowed, seesPlans] = await Promise.all([
      this.access.employeeFilter(actor, 'checklist.read'),
      this.access.employeeFilter(actor, 'employee.read_private'),
    ]);
    return {
      companyId: actor.companyId,
      employee: allowed,
      OR: [{ kind: 'onboarding' }, { employee: seesPlans }],
    };
  }

  private async known(actor: UserActor, cursor: string): Promise<string> {
    const last = await this.prisma.client.checklist.findUnique({
      where: { companyId_id: { companyId: actor.companyId, id: cursor } },
      select: { id: true },
    });
    if (!last) throw AppError.invalid('invalid_cursor', 'Start again from the first page');
    return last.id;
  }

  /**
   * Who may tick off what, see docs/permissions.md. The permission alone is not enough: it
   * includes everyone's own checklist, and then someone who leaves could say themself that IT
   * has closed their login.
   */
  private async rightsOver(actor: UserActor, employeeIds: string[]) {
    const [updates, looksAfter] = await Promise.all([
      this.access.covered(actor, 'checklist.update', employeeIds),
      this.access.covered(actor, 'employee.update', employeeIds),
    ]);
    return (employeeId: string, assignee: ChecklistAssignee): boolean => {
      if (!updates.has(employeeId)) return false;
      if (assignee === 'employee') return true;
      if (employeeId === actor.employeeId) return false;
      return assignee === 'manager' || looksAfter.has(employeeId);
    };
  }

  private async describe(actor: UserActor, rows: ChecklistRow[]): Promise<ChecklistDetails[]> {
    const { companyId } = actor;
    const employeeIds = rows.map((row) => row.employeeId);
    const doneBy = rows.flatMap((row) => row.tasks.flatMap((task) => task.completedBy ?? []));
    const [names, accounts, mayTickOff] = await Promise.all([
      this.people.names(companyId, employeeIds),
      this.directory.accounts(this.prisma.client, companyId, doneBy),
      this.rightsOver(actor, employeeIds),
    ]);
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      employee: { id: row.employeeId, name: names.get(row.employeeId)! },
      createdAt: row.createdAt.toISOString(),
      tasks: row.tasks.map((task) => ({
        id: task.id,
        title: task.title,
        assignee: task.assignee,
        dueOn: toDay(task.dueOn),
        completedAt: task.completedAt === null ? null : task.completedAt.toISOString(),
        completedBy:
          task.completedBy === null
            ? null
            : { id: task.completedBy, name: accounts.get(task.completedBy)!.name },
        canUpdate: mayTickOff(row.employeeId, task.assignee),
      })),
    }));
  }
}
