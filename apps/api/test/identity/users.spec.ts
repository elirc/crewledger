import { companyUserSchema, type CompanyUser, type Page } from '@crewledger/contracts';
import type { AssignedRole, User } from '@crewledger/db';
import { startApp, type TestApp } from '../app';

const missing = '0197a5b0-0000-7000-8000-000000000001';

describe('accounts of a company', () => {
  let t: TestApp;
  let companyId: string;
  let admin: User;

  beforeAll(async () => {
    t = await startApp();
    await t.app.listen(0);
  });
  beforeEach(async () => {
    await t.reset();
    companyId = (await t.make.company()).id;
    admin = await named('Ines Duval', ['company_admin']);
  });
  afterAll(() => t.stop());

  const named = async (displayName: string, roles: AssignedRole[] = [], company = companyId) => {
    const { id } = await t.make.user(company, { roles });
    return t.prisma.user.update({ where: { id }, data: { displayName } });
  };
  const list = async (query: object = {}, as = admin): Promise<Page<CompanyUser>> => {
    const res = await (await t.as(as)).get('/api/app/users').query(query).expect(200);
    for (const item of res.body.items) companyUserSchema.strict().parse(item);
    return res.body;
  };
  const names = (page: Page<CompanyUser>) => page.items.map((item) => item.displayName);
  /** What an admin sees on a page that was loaded just now. */
  const current = async (userId: string) => {
    const roles = await t.prisma.userRole.findMany({ where: { userId } });
    const departments = await t.prisma.hrPartnerDepartment.findMany({ where: { userId } });
    return {
      roles: roles.map((row) => row.role),
      hrDepartmentIds: departments.map((row) => row.departmentId),
    };
  };
  const assign = async (id: string, body: object, as = admin) =>
    (await t.as(as)).put(`/api/app/users/${id}/roles`).send({ before: await current(id), ...body });
  const rolesOf = async (user: User) =>
    (await t.prisma.userRole.findMany({ where: { userId: user.id } })).map((row) => row.role);

  describe('GET /api/app/users', () => {
    it('goes through everyone once, by name, also when names repeat', async () => {
      for (const name of ['Petra Vance', 'Hana Brook', 'Petra Vance', 'Petra Vance', 'Luis Amado'])
        await named(name);
      const seen: CompanyUser[] = [];
      let cursor: string | null = null;
      do {
        const page: Page<CompanyUser> = await list({ limit: 2, ...(cursor && { cursor }) });
        expect(page.items).toHaveLength(2);
        seen.push(...page.items);
        cursor = page.nextCursor;
      } while (cursor);
      expect(seen.map((item) => item.displayName)).toEqual([
        'Hana Brook',
        'Ines Duval',
        'Luis Amado',
        'Petra Vance',
        'Petra Vance',
        'Petra Vance',
      ]);
      expect(new Set(seen.map((item) => item.id)).size).toBe(6);
    });

    it('finds people by a part of their name or address', async () => {
      const petra = await named('Petra Vance');
      await named('Luis Amado');
      expect(names(await list({ search: ' vANc ' }))).toEqual(['Petra Vance']);
      expect(names(await list({ search: petra.email.toUpperCase() }))).toEqual(['Petra Vance']);
      expect(names(await list({ search: 'nobody' }))).toEqual([]);
    });

    it('shows roles, departments and closed accounts', async () => {
      const department = await t.make.department(companyId);
      const partner = await t.make.user(companyId, {
        employee: await t.make.employee(companyId, { firstName: 'Sol', lastName: 'Marchetti' }),
        roles: ['hr_partner'],
        hrDepartmentIds: [department.id],
      });
      await t.prisma.user.update({ where: { id: partner.id }, data: { disabledAt: new Date() } });
      const { items } = await list({ search: 'marchetti' });
      expect(items).toEqual([
        {
          id: partner.id,
          email: partner.email,
          displayName: 'Sol Marchetti',
          employeeId: partner.employeeId,
          disabled: true,
          roles: ['hr_partner'],
          hrDepartmentIds: [department.id],
        },
      ]);
    });

    it('never shows another company, nor accepts a cursor from one', async () => {
      const { id: other } = await t.make.company();
      const stranger = await named('Eve Stranger', ['company_admin'], other);
      expect(names(await list())).toEqual(['Ines Duval']);
      expect(names(await list({}, stranger))).toEqual(['Eve Stranger']);
      const res = await (await t.as(admin)).get('/api/app/users').query({ cursor: stranger.id });
      expect([res.status, res.body.code]).toEqual([422, 'invalid_cursor']);
    });
  });

  it('is for company admins only', async () => {
    const boss = await t.make.employee(companyId);
    await t.make.employee(companyId, { managerId: boss.id });
    const target = await named('Petra Vance');
    const others = [
      await t.make.user(companyId, { employee: boss }),
      await named('Sol Marchetti', ['hr_partner']),
      await named('Greta Holm', ['payroll_admin']),
      await t.make.user(null, { roles: ['system_admin'] }),
    ];
    for (const other of others) {
      await (await t.as(other)).get('/api/app/users').expect(403);
      expect((await assign(target.id, { roles: ['payroll_admin'] }, other)).status).toBe(403);
    }
    await t.http().get('/api/app/users').expect(401);
    await t.http().put(`/api/app/users/${target.id}/roles`).send({ roles: [] }).expect(401);
    expect(await rolesOf(target)).toEqual([]);
  });

  describe('PUT /api/app/users/:id/roles', () => {
    it('replaces the roles, from the next request on, and records who did it', async () => {
      const petra = await named('Petra Vance', ['company_admin']);
      const department = await t.make.department(companyId);
      const res = await assign(petra.id, {
        roles: ['hr_partner', 'payroll_admin', 'hr_partner'],
        hrDepartmentIds: [department.id.toUpperCase()],
      });
      expect(res.status).toBe(200);
      expect(companyUserSchema.strict().parse(res.body)).toMatchObject({
        id: petra.id,
        roles: ['hr_partner', 'payroll_admin'],
        hrDepartmentIds: [department.id],
      });
      const me = await (await t.as(petra)).get('/api/app/me').expect(200);
      expect(me.body.roles.sort()).toEqual(['hr_partner', 'payroll_admin']);

      expect(await t.prisma.auditEntry.findMany()).toMatchObject([
        {
          companyId,
          actorType: 'user',
          actorId: admin.id,
          action: 'user.roles_changed',
          targetType: 'user',
          targetId: petra.id,
          details: {
            rolesAdded: ['hr_partner', 'payroll_admin'],
            rolesRemoved: ['company_admin'],
            hrDepartmentsAdded: [department.id],
            hrDepartmentsRemoved: [],
          },
        },
      ]);
      const events = await t.prisma.outboxEvent.findMany({ orderBy: { id: 'asc' } });
      expect(events.map(({ type, payload }) => ({ type, payload }))).toEqual(
        ['hr_partner', 'payroll_admin'].map((role) => ({
          type: 'user.role_granted',
          payload: { userId: petra.id, role, grantedBy: admin.id },
        })),
      );
    });

    it('announces it when an HR partner gets more departments', async () => {
      const [ops, sales] = [await t.make.department(companyId), await t.make.department(companyId)];
      const partner = await t.make.user(companyId, {
        roles: ['hr_partner'],
        hrDepartmentIds: [ops.id],
      });
      await assign(partner.id, { roles: ['hr_partner'], hrDepartmentIds: [ops.id, sales.id] });
      expect(await t.prisma.auditEntry.findMany()).toMatchObject([
        { details: { rolesAdded: [], hrDepartmentsAdded: [sales.id] } },
      ]);
      expect(await t.prisma.outboxEvent.findMany()).toMatchObject([
        { type: 'user.role_granted', payload: { userId: partner.id, role: 'hr_partner' } },
      ]);
    });

    it('takes the departments away together with the role', async () => {
      const partner = await t.make.user(companyId, {
        roles: ['hr_partner'],
        hrDepartmentIds: [(await t.make.department(companyId)).id],
      });
      expect((await assign(partner.id, { roles: [] })).body).toMatchObject({
        roles: [],
        hrDepartmentIds: [],
      });
      expect(await t.prisma.hrPartnerDepartment.count()).toBe(0);
      expect(await t.prisma.outboxEvent.count()).toBe(0);
    });

    it('does not bring back what another admin took away in the meantime', async () => {
      const marta = await named('Marta Lindgren', ['company_admin']);
      const greta = await named('Greta Holm', ['payroll_admin']);
      const department = await t.make.department(companyId);
      const before = await current(greta.id);
      expect((await assign(greta.id, { before, roles: [] })).status).toBe(200);

      const partner = { roles: ['payroll_admin', 'hr_partner'], hrDepartmentIds: [department.id] };
      const late = await assign(greta.id, { before, ...partner }, marta);
      expect([late.status, late.body.code]).toEqual([409, 'roles_changed']);
      expect(await rolesOf(greta)).toEqual([]);
      expect(await t.prisma.auditEntry.count()).toBe(1);
    });

    it('notices that the departments changed as well', async () => {
      const [ops, sales] = [await t.make.department(companyId), await t.make.department(companyId)];
      const partner = await t.make.user(companyId, {
        roles: ['hr_partner'],
        hrDepartmentIds: [ops.id, sales.id],
      });
      const before = await current(partner.id);
      const save = (ids: string[]) =>
        assign(partner.id, { before, roles: ['hr_partner'], hrDepartmentIds: ids });
      expect((await save([ops.id])).status).toBe(200);
      expect((await save([ops.id, sales.id])).status).toBe(409);
      expect((await current(partner.id)).hrDepartmentIds).toEqual([ops.id]);
    });

    it('wants to know what the admin was looking at', async () => {
      const petra = await named('Petra Vance');
      const res = await assign(petra.id, { before: undefined, roles: ['payroll_admin'] });
      expect(res.status).toBe(422);
      expect(res.body.errors).toMatchObject([{ path: 'before' }]);
    });

    it('records nothing when nothing changes', async () => {
      const greta = await named('Greta Holm', ['payroll_admin']);
      expect((await assign(greta.id, { roles: ['payroll_admin'] })).status).toBe(200);
      expect(await t.prisma.auditEntry.count()).toBe(0);
      expect(await t.prisma.outboxEvent.count()).toBe(0);
    });

    it('lets nobody change their own roles, however the ID is written', async () => {
      for (const id of [admin.id, admin.id.toUpperCase()]) {
        const res = await assign(id, { roles: ['company_admin', 'payroll_admin'] });
        expect([res.status, res.body.code]).toEqual([403, 'own_roles']);
      }
      expect(await rolesOf(admin)).toEqual(['company_admin']);
    });

    it('never grants system administrator, nor a role that is derived', async () => {
      const petra = await named('Petra Vance');
      for (const role of ['system_admin', 'manager', 'employee'])
        expect((await assign(petra.id, { roles: [role] })).status).toBe(422);
      expect(await rolesOf(petra)).toEqual([]);
    });

    it('does not know people of another company', async () => {
      const { id: other } = await t.make.company();
      const stranger = await named('Eve Stranger', [], other);
      expect((await assign(stranger.id, { roles: ['payroll_admin'] })).status).toBe(404);
      expect((await assign(missing, { roles: ['payroll_admin'] })).status).toBe(404);
      expect(await rolesOf(stranger)).toEqual([]);
    });

    it('wants departments of this company for an HR partner, and only for one', async () => {
      const petra = await named('Petra Vance');
      const mine = (await t.make.department(companyId)).id;
      const theirs = (await t.make.department((await t.make.company()).id)).id;
      const refused = [
        { roles: ['hr_partner'] },
        { roles: ['payroll_admin'], hrDepartmentIds: [mine] },
        { roles: ['hr_partner'], hrDepartmentIds: [mine, theirs] },
      ];
      for (const body of refused) {
        const res = await assign(petra.id, body);
        expect(res.status).toBe(422);
        expect(res.body.errors).toMatchObject([{ path: 'hrDepartmentIds' }]);
      }
      expect(await rolesOf(petra)).toEqual([]);
      expect(await t.prisma.hrPartnerDepartment.count()).toBe(0);
      expect(await t.prisma.auditEntry.count()).toBe(0);
    });

    it('keeps an archived department that someone has, and adds no other', async () => {
      const [kept, open, closed] = [
        await t.make.department(companyId),
        await t.make.department(companyId),
        await t.make.department(companyId),
      ];
      const partner = await t.make.user(companyId, {
        roles: ['hr_partner'],
        hrDepartmentIds: [kept.id],
      });
      await t.prisma.department.updateMany({
        where: { id: { in: [kept.id, closed.id] } },
        data: { archivedAt: new Date() },
      });
      const save = (...ids: string[]) =>
        assign(partner.id, { roles: ['hr_partner'], hrDepartmentIds: ids });
      expect((await save(kept.id, open.id)).status).toBe(200);
      const res = await save(kept.id, open.id, closed.id);
      expect([res.status, res.body.code]).toEqual([409, 'department_archived']);
      expect((await current(partner.id)).hrDepartmentIds.sort()).toEqual([kept.id, open.id].sort());
    });

    it('leaves one admin when two remove each other at the same moment', async () => {
      const second = await named('Marta Lindgren', ['company_admin']);
      const results = await Promise.all([
        assign(second.id, { roles: [] }, admin),
        assign(admin.id, { roles: [] }, second),
      ]);
      expect(results.map((res) => res.status).sort()).toEqual([200, 403]);
      expect([...(await rolesOf(admin)), ...(await rolesOf(second))]).toEqual(['company_admin']);
    });
  });
});
