import { Injectable } from '@nestjs/common';
import type { AssignRoles, CompanyUser, Page, UserListQuery } from '@crewledger/contracts';
import type { Db, Prisma } from '@crewledger/db';
import { scopesFor } from '@crewledger/permissions';
import { AccessService } from '../../platform/access.service';
import type { UserActor } from '../../platform/actor';
import { Outbox } from '../../platform/events';
import { AppError } from '../../platform/problem';
import { PrismaService } from '../../platform/prisma.service';
import { AuditService } from '../audit';
import { OrgService } from '../org';

const fields = {
  id: true,
  email: true,
  displayName: true,
  employeeId: true,
  disabledAt: true,
  roles: { select: { role: true }, orderBy: { role: 'asc' } },
} as const satisfies Prisma.UserSelect;

type UserRow = Prisma.UserGetPayload<{ select: typeof fields }>;

/** The accounts of one company, for its company admins. */
@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly org: OrgService,
    private readonly audit: AuditService,
    private readonly outbox: Outbox,
  ) {}

  async list(actor: UserActor, query: UserListQuery): Promise<Page<CompanyUser>> {
    this.access.assertCompany(actor, 'user.read');
    const { companyId } = actor;
    const conditions: Prisma.UserWhereInput[] = [{ companyId }];
    if (query.search) {
      const contains = { contains: query.search, mode: 'insensitive' } as const;
      conditions.push({ OR: [{ displayName: contains }, { email: contains }] });
    }
    if (query.cursor) {
      const last = await this.prisma.client.user.findFirst({
        where: { companyId, id: query.cursor },
        select: { id: true, displayName: true },
      });
      if (!last) {
        throw AppError.invalid('invalid_cursor', 'This page is gone. Go back to the first one');
      }
      const { id, displayName } = last;
      conditions.push({
        OR: [{ displayName: { gt: displayName } }, { displayName, id: { gt: id } }],
      });
    }
    const rows = await this.prisma.client.user.findMany({
      where: { AND: conditions },
      orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
      take: query.limit + 1,
      select: fields,
    });
    const page = rows.slice(0, query.limit);
    const departments = await this.org.partnerDepartments(
      this.prisma.client,
      companyId,
      page.map((row) => row.id),
    );
    return {
      items: page.map((row) => toCompanyUser(row, departments.get(row.id))),
      nextCursor: rows.length > page.length ? page.at(-1)!.id : null,
    };
  }

  /** Replaces the assigned roles. The new ones count from the person's next request. */
  async assignRoles(actor: UserActor, id: string, input: AssignRoles): Promise<CompanyUser> {
    this.access.assertCompany(actor, 'user.assign_role');
    return this.prisma.transaction(async (tx) => {
      const { me, target } = await this.lockBoth(tx, actor, id);
      if (!target) throw AppError.notFound('The account');
      if (target.id === actor.userId) {
        throw new AppError(
          403,
          'own_roles',
          'You cannot change your own roles. Ask another company admin',
        );
      }
      // Two admins who remove each other at the same moment would both pass the check above,
      // and leave the company without one.
      const mine = me?.roles.map(({ role }) => role) ?? [];
      if (!scopesFor(mine, 'user.assign_role').has('company')) throw AppError.forbidden();

      const { companyId } = actor;
      const partners = await this.org.partnerDepartments(tx, companyId, [target.id]);
      const { roles: before, hrDepartmentIds } = toCompanyUser(target, partners.get(target.id));
      if (
        !sameMembers(before, input.before.roles) ||
        !sameMembers(hrDepartmentIds, input.before.hrDepartmentIds)
      ) {
        throw AppError.conflict(
          'roles_changed',
          'Someone else has just changed these roles. Reload and try again',
        );
      }
      const added = input.roles.filter((role) => !before.includes(role));
      const removed = before.filter((role) => !input.roles.includes(role));
      await tx.userRole.deleteMany({ where: { userId: target.id, role: { in: removed } } });
      await tx.userRole.createMany({ data: added.map((role) => ({ userId: target.id, role })) });
      const departments = await this.org.assignPartner(
        tx,
        companyId,
        target.id,
        input.hrDepartmentIds,
      );

      const changes = {
        rolesAdded: added,
        rolesRemoved: removed,
        hrDepartmentsAdded: departments.added,
        hrDepartmentsRemoved: departments.removed,
      };
      if (Object.values(changes).some((list) => list.length > 0)) {
        const subject = { type: 'user', id: target.id, companyId };
        await this.audit.record(tx, actor, 'user.roles_changed', subject, changes);
      }
      // Another department shows an HR partner more salaries, so it counts as a new grant.
      const granted = new Set(added);
      if (departments.added.length > 0) granted.add('hr_partner');
      for (const role of granted) {
        const payload = { userId: target.id, role, grantedBy: actor.userId };
        await this.outbox.publish(tx, companyId, 'user.role_granted', payload);
      }

      const row = await tx.user.findUniqueOrThrow({
        where: { companyId_id: { companyId, id: target.id } },
        select: fields,
      });
      const assigned = await this.org.partnerDepartments(tx, companyId, [row.id]);
      return toCompanyUser(row, assigned.get(row.id));
    });
  }

  /**
   * Locks the admin and the person whose roles change, always in the same order so that two
   * of these cannot block each other. The roles are read after the lock, so they are current.
   */
  private async lockBoth(tx: Db, actor: UserActor, id: string) {
    const { companyId, userId } = actor;
    const locked = await tx.$queryRaw<{ id: string; is_target: boolean }[]>`
      SELECT id, id = ${id}::uuid AS is_target FROM users
      WHERE company_id = ${companyId}::uuid AND id IN (${userId}::uuid, ${id}::uuid)
      ORDER BY id FOR NO KEY UPDATE`;
    const rows = await tx.user.findMany({
      where: { companyId, id: { in: locked.map((row) => row.id) } },
      select: fields,
    });
    // The ID as the database writes it. The one in the URL may be in capitals.
    const targetId = locked.find((row) => row.is_target)?.id;
    return {
      me: rows.find((row) => row.id === userId),
      target: rows.find((row) => row.id === targetId),
    };
  }
}

const sameMembers = (a: string[], b: string[]) =>
  a.length === b.length && a.every((member) => b.includes(member));

function toCompanyUser(row: UserRow, hrDepartmentIds: string[] = []): CompanyUser {
  return {
    id: row.id,
    email: row.email,
    displayName: row.displayName,
    employeeId: row.employeeId,
    disabled: row.disabledAt !== null,
    // Nobody in a company should have it, and this is not the place to hand it out.
    roles: row.roles.flatMap(({ role }) => (role === 'system_admin' ? [] : [role])),
    hrDepartmentIds,
  };
}
