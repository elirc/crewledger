import { Injectable } from '@nestjs/common';
import type {
  CreateDepartment,
  CreatePosition,
  Department,
  DepartmentNode,
  Position,
} from '@crewledger/contracts';
import { toDate } from '@crewledger/dates';
import { Prisma, type Db } from '@crewledger/db';
import { AccessService } from '../../platform/access.service';
import type { UserActor } from '../../platform/actor';
import { Clock } from '../../platform/clock';
import { PrismaService } from '../../platform/prisma.service';
import { AppError } from '../../platform/problem';
import { AuditService } from '../audit';

const departmentFields = { id: true, parentId: true, code: true, name: true } as const;
const positionFields = { id: true, code: true, title: true } as const;

@Injectable()
export class OrgService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly clock: Clock,
    private readonly audit: AuditService,
  ) {}

  async departmentTree(actor: UserActor): Promise<DepartmentNode[]> {
    this.access.assertCompany(actor, 'org.read');
    const rows = await this.prisma.client.department.findMany({
      where: { companyId: actor.companyId, archivedAt: null },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: departmentFields,
    });
    const covers = await this.access.departmentCheck(actor, 'org.update');
    const nodes = new Map<string, DepartmentNode>(
      rows.map((row) => [row.id, { ...row, canUpdate: covers(row.id), children: [] }]),
    );
    const top: DepartmentNode[] = [];
    for (const node of nodes.values()) {
      const parent = node.parentId === null ? undefined : nodes.get(node.parentId);
      (parent?.children ?? top).push(node);
    }
    return top;
  }

  async createDepartment(actor: UserActor, input: CreateDepartment): Promise<Department> {
    const { companyId } = actor;
    if (input.parentId !== null) await this.department(companyId, input.parentId);
    await this.access.assertDepartment(actor, 'org.update', input.parentId);
    return orCodeTaken('department', () =>
      this.prisma.transaction(async (tx) => {
        const tree = await lockTree(tx, companyId);
        if (input.parentId !== null) assertOpen(tree, input.parentId);
        return tx.department.create({ data: { companyId, ...input }, select: departmentFields });
      }),
    );
  }

  async renameDepartment(actor: UserActor, id: string, name: string): Promise<Department> {
    const { companyId } = actor;
    const department = await this.department(companyId, id);
    await this.access.assertDepartment(actor, 'org.update', id);
    if (department.archivedAt) throw departmentArchived();
    return this.prisma.client.department.update({
      where: { companyId_id: { companyId, id } },
      data: { name },
      select: departmentFields,
    });
  }

  /**
   * An HR partner may rearrange what is below their departments. The department they are
   * assigned to stays where it is, because its place is up to whoever looks after the parent.
   *
   * Looking after a department opens the pay of the people in it. So nobody moves one into
   * their own, even with the `company` scope. Someone else has to do that. Every move is in the
   * audit log for the same reason.
   */
  async moveDepartment(actor: UserActor, id: string, parentId: string | null): Promise<Department> {
    const { companyId } = actor;
    const department = await this.department(companyId, id);
    if (parentId !== null) await this.department(companyId, parentId);
    for (const touched of [id, department.parentId, parentId]) {
      await this.access.assertDepartment(actor, 'org.update', touched);
    }
    return this.prisma.transaction(async (tx) => {
      const tree = await lockTree(tx, companyId);
      assertOpen(tree, id);
      if (parentId !== null) assertOpen(tree, parentId);
      // The access check above was about the old parent, so that must still be the parent.
      if (tree.find((row) => row.id === id)?.parentId !== department.parentId) {
        throw AppError.conflict(
          'department_changed',
          'Someone else has just moved this department. Reload and try again',
        );
      }
      // Decided on the locked tree. AccessService answered before the lock, and a department
      // further up may have moved since then.
      const own = await this.ownDepartments(tx, actor, tree);
      if (parentId !== null && own.has(parentId) && !own.has(id)) {
        throw new AppError(
          403,
          'own_departments',
          'Someone else has to move a department into the ones you look after',
        );
      }
      if (parentId !== null && withDescendants(tree, id).has(parentId)) {
        throw AppError.conflict(
          'department_cycle',
          'A department cannot be moved into itself or into a department below it',
        );
      }
      const moved = await tx.department.update({
        where: { companyId_id: { companyId, id } },
        data: { parentId },
        select: departmentFields,
      });
      if (moved.parentId !== department.parentId) {
        await this.audit.record(
          tx,
          actor,
          'department.moved',
          { type: 'department', id: moved.id, companyId },
          { from: department.parentId, to: moved.parentId },
        );
      }
      return moved;
    });
  }

  /**
   * Archiving twice is fine. Only an empty department can go. It disappears from its parent,
   * so an HR partner has to look after that one too, the same as for a move.
   */
  async archiveDepartment(actor: UserActor, id: string): Promise<void> {
    const { companyId } = actor;
    const department = await this.department(companyId, id);
    for (const touched of [id, department.parentId]) {
      await this.access.assertDepartment(actor, 'org.update', touched);
    }
    await this.prisma.transaction(async (tx) => {
      const tree = await lockTree(tx, companyId);
      if (tree.find((row) => row.id === id)?.archivedAt) return;
      if (tree.some((row) => row.parentId === id && !row.archivedAt)) {
        throw AppError.conflict(
          'department_has_children',
          'Move or archive the departments inside it first',
        );
      }
      // Waits for anyone who is being put into this department right now.
      await tx.$queryRaw`
        SELECT id FROM departments
        WHERE company_id = ${companyId}::uuid AND id = ${id}::uuid FOR UPDATE`;
      // People who are due to start or to move here later count as well.
      const people = await tx.jobAssignment.count({
        where: {
          companyId,
          departmentId: id,
          supersededAt: null,
          OR: [{ effectiveTo: null }, { effectiveTo: { gt: toDate(actor.today) } }],
        },
      });
      if (people > 0) {
        throw AppError.conflict(
          'department_has_people',
          'Move the people in it to another department first',
        );
      }
      await tx.department.update({
        where: { companyId_id: { companyId, id } },
        data: { archivedAt: this.clock.now() },
      });
    });
  }

  async positions(actor: UserActor): Promise<Position[]> {
    this.access.assertCompany(actor, 'org.read');
    return this.prisma.client.position.findMany({
      where: { companyId: actor.companyId, archivedAt: null },
      orderBy: [{ title: 'asc' }, { id: 'asc' }],
      select: positionFields,
    });
  }

  /**
   * Departments share the positions, so a change to one reaches the whole company. That is
   * why these ask for the company scope, which an HR partner does not have.
   */
  async createPosition(actor: UserActor, input: CreatePosition): Promise<Position> {
    this.access.assertCompany(actor, 'org.update');
    const data = { companyId: actor.companyId, ...input };
    return orCodeTaken('position', () =>
      this.prisma.client.position.create({ data, select: positionFields }),
    );
  }

  async renamePosition(actor: UserActor, id: string, title: string): Promise<Position> {
    this.access.assertCompany(actor, 'org.update');
    const position = await this.position(actor.companyId, id);
    if (position.archivedAt) throw positionArchived();
    return this.prisma.client.position.update({
      where: { companyId_id: { companyId: actor.companyId, id } },
      data: { title },
      select: positionFields,
    });
  }

  /** People who hold it keep it. It can no longer be given to someone else. */
  async archivePosition(actor: UserActor, id: string): Promise<void> {
    this.access.assertCompany(actor, 'org.update');
    await this.position(actor.companyId, id);
    await this.prisma.client.position.updateMany({
      where: { companyId: actor.companyId, id, archivedAt: null },
      data: { archivedAt: this.clock.now() },
    });
  }

  /**
   * Refuses to put someone into something that is archived. The department cannot be archived
   * before your transaction ends.
   */
  async assertOpen(
    tx: Db,
    companyId: string,
    { departmentId, positionId }: { departmentId?: string; positionId?: string },
  ): Promise<void> {
    if (departmentId !== undefined) {
      const [department] = await tx.$queryRaw<{ archived: boolean }[]>`
        SELECT archived_at IS NOT NULL AS archived FROM departments
        WHERE company_id = ${companyId}::uuid AND id = ${departmentId}::uuid FOR KEY SHARE`;
      if (!department) throw AppError.notFound('The department');
      if (department.archived) throw departmentArchived();
    }
    if (positionId !== undefined) {
      const position = await this.position(companyId, positionId, tx);
      if (position.archivedAt) throw positionArchived();
    }
  }

  /**
   * What the actor looks after as an HR partner at this moment. `AccessService` remembers its
   * answer for the whole request, which is too old once you had to wait for a lock.
   */
  async ownDepartments(tx: Db, actor: UserActor, tree?: TreeRow[]): Promise<Set<string>> {
    const { companyId, userId } = actor;
    const assigned = (await this.partnerDepartments(tx, companyId, [userId])).get(userId) ?? [];
    if (assigned.length === 0) return new Set();
    const rows = tree ?? (await readTree(tx, companyId));
    return new Set(assigned.flatMap((id) => [...withDescendants(rows, id)]));
  }

  /** The department itself and everything below it. */
  async departmentAndBelow(companyId: string, id: string): Promise<string[]> {
    const tree = await readTree(this.prisma.client, companyId);
    if (!tree.some((row) => row.id === id)) throw AppError.notFound('The department');
    return [...withDescendants(tree, id)];
  }

  /** What to call departments and positions, by ID. Archived ones keep their name. */
  async labels(
    companyId: string,
    { departmentIds, positionIds }: { departmentIds: string[]; positionIds: string[] },
  ): Promise<Map<string, string>> {
    const [departments, positions] = await Promise.all([
      this.prisma.client.department.findMany({
        where: { companyId, id: { in: departmentIds } },
        select: { id: true, name: true },
      }),
      this.prisma.client.position.findMany({
        where: { companyId, id: { in: positionIds } },
        select: { id: true, title: true },
      }),
    ]);
    return new Map([
      ...departments.map((row) => [row.id, row.name] as const),
      ...positions.map((row) => [row.id, row.title] as const),
    ]);
  }

  /** The departments each HR partner is assigned to, without the ones below them. */
  async partnerDepartments(
    db: Db,
    companyId: string,
    userIds: string[],
  ): Promise<Map<string, string[]>> {
    const rows = await db.hrPartnerDepartment.findMany({
      where: { companyId, userId: { in: userIds } },
      orderBy: { departmentId: 'asc' },
      select: { userId: true, departmentId: true },
    });
    const found = new Map<string, string[]>();
    for (const { userId, departmentId } of rows) {
      found.set(userId, [...(found.get(userId) ?? []), departmentId]);
    }
    return found;
  }

  /**
   * Replaces the departments of an HR partner and returns what changed. Identity decides
   * who may do this, and audits it. An archived department can stay but not be added, because
   * it would open the records and the pay of everyone who left from there.
   *
   * Lock the account first. Otherwise two changes at the same moment can both leave their
   * departments behind.
   */
  async assignPartner(
    tx: Db,
    companyId: string,
    userId: string,
    departmentIds: string[],
  ): Promise<{ added: string[]; removed: string[] }> {
    const wanted = [...new Set(departmentIds)];
    // Waits for someone who is archiving one of them right now.
    const known = await tx.$queryRaw<{ id: string; archived: boolean }[]>`
      SELECT id, archived_at IS NOT NULL AS archived FROM departments
      WHERE company_id = ${companyId}::uuid AND id = ANY(${wanted}::uuid[])
      ORDER BY id FOR KEY SHARE`;
    if (known.length !== wanted.length) {
      throw AppError.invalid('unknown_department', 'One of the departments does not exist', [
        { path: 'hrDepartmentIds', message: 'Choose departments of your company' },
      ]);
    }
    const before = (await this.partnerDepartments(tx, companyId, [userId])).get(userId) ?? [];
    const added = wanted.filter((id) => !before.includes(id));
    const removed = before.filter((id) => !wanted.includes(id));
    if (known.some((row) => row.archived && added.includes(row.id))) throw departmentArchived();
    await tx.hrPartnerDepartment.deleteMany({
      where: { companyId, userId, departmentId: { in: removed } },
    });
    await tx.hrPartnerDepartment.createMany({
      data: added.map((departmentId) => ({ companyId, userId, departmentId })),
    });
    return { added, removed };
  }

  private async department(companyId: string, id: string) {
    const row = await this.prisma.client.department.findUnique({
      where: { companyId_id: { companyId, id } },
    });
    if (!row) throw AppError.notFound('The department');
    return row;
  }

  private async position(companyId: string, id: string, db: Db = this.prisma.client) {
    const row = await db.position.findUnique({
      where: { companyId_id: { companyId, id } },
    });
    if (!row) throw AppError.notFound('The position');
    return row;
  }
}

type TreeRow = { id: string; parentId: string | null; archivedAt: Date | null };

/**
 * Lets one change to a company's tree happen at a time. Otherwise two moves that are each
 * fine could form a circle together. The rows are read again after the lock, because a query
 * that had to wait does not see departments that were created in the meantime.
 */
async function lockTree(tx: Db, companyId: string): Promise<TreeRow[]> {
  await tx.$queryRaw`
    SELECT id FROM departments WHERE company_id = ${companyId}::uuid
    ORDER BY id FOR NO KEY UPDATE`;
  return readTree(tx, companyId);
}

const readTree = (db: Db, companyId: string): Promise<TreeRow[]> =>
  db.department.findMany({
    where: { companyId },
    select: { id: true, parentId: true, archivedAt: true },
  });

function assertOpen(tree: TreeRow[], id: string): void {
  if (tree.find((row) => row.id === id)?.archivedAt) throw departmentArchived();
}

function withDescendants(tree: TreeRow[], id: string): Set<string> {
  const found = new Set([id]);
  // A Set visits what is added to it while it is being walked.
  for (const parent of found) {
    for (const row of tree) if (row.parentId === parent) found.add(row.id);
  }
  return found;
}

const departmentArchived = () =>
  AppError.conflict('department_archived', 'This department is archived');
const positionArchived = () => AppError.conflict('position_archived', 'This position is archived');

async function orCodeTaken<T>(what: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw AppError.conflict(
        'code_taken',
        `This code already belongs to another ${what}, which may be archived`,
      );
    }
    throw error;
  }
}
