import { toDate } from '@crewledger/dates';
import type { DepartmentNode } from '@crewledger/contracts';
import { startApp, type TestApp } from '../app';
import { overtakenBy } from '../overtaken';

describe('departments', () => {
  let t: TestApp;
  let companyId: string;
  let ops: { id: string };
  let warehouse: { id: string };
  let finance: { id: string };
  let admin: Awaited<ReturnType<TestApp['as']>>;

  beforeAll(async () => {
    t = await startApp();
    // Two requests at the same time need a server that stays open between them.
    await t.app.listen(0);
  });
  afterAll(() => t.stop());

  // Operations > Warehouse, and Finance beside them.
  beforeEach(async () => {
    await t.reset();
    companyId = (await t.make.company()).id;
    ops = await t.make.department(companyId, { name: 'Operations' });
    warehouse = await t.make.department(companyId, { name: 'Warehouse', parentId: ops.id });
    finance = await t.make.department(companyId, { name: 'Finance' });
    admin = await t.as(await t.make.user(companyId, { roles: ['company_admin'] }));
  });

  const url = (id: string, action = '') => `/api/app/org/departments/${id}${action}`;
  const partnerOf = async (...hrDepartmentIds: string[]) =>
    t.as(await t.make.user(companyId, { roles: ['hr_partner'], hrDepartmentIds }));
  const tree = async () => {
    const outline = (nodes: DepartmentNode[]): unknown[] =>
      nodes.map((n) => (n.children.length > 0 ? [n.name, outline(n.children)] : n.name));
    const res = await admin.get('/api/app/org/departments').expect(200);
    return outline(res.body.items as DepartmentNode[]);
  };

  it('are a tree, sorted by name, without the archived ones', async () => {
    await t.make.department(companyId, { name: 'Delivery', parentId: ops.id });
    const old = await t.make.department(companyId, { name: 'Fax room' });
    await admin.post(url(old.id, '/archive')).expect(204);
    expect(await tree()).toEqual(['Finance', ['Operations', ['Delivery', 'Warehouse']]]);
  });

  it('can be read by every employee, but not by a guest', async () => {
    const employee = await t.make.employee(companyId, { departmentId: finance.id });
    const colleague = await t.as(await t.make.user(companyId, { employee }));
    const res = await colleague.get('/api/app/org/departments').expect(200);
    expect(res.body.items).toHaveLength(2);
    await t.http().get('/api/app/org/departments').expect(401);
  });

  it('say which of them the caller may change', async () => {
    const cold = await t.make.department(companyId, { parentId: warehouse.id });
    const editable = async (client: typeof admin) => {
      const res = await client.get('/api/app/org/departments').expect(200);
      const flat = (nodes: DepartmentNode[]): DepartmentNode[] =>
        nodes.flatMap((node) => [node, ...flat(node.children)]);
      const all = flat(res.body.items as DepartmentNode[]);
      expect(all).toHaveLength(4);
      return all.filter((node) => node.canUpdate).map((node) => node.id);
    };
    const employee = await t.make.employee(companyId, { departmentId: ops.id });
    const colleague = await t.as(await t.make.user(companyId, { employee }));
    expect(await editable(colleague)).toEqual([]);
    expect((await editable(await partnerOf(warehouse.id))).sort()).toEqual(
      [warehouse.id, cold.id].sort(),
    );
    expect(await editable(admin)).toHaveLength(4);
  });

  it('can only be changed by the people who look after them', async () => {
    const employee = await t.make.employee(companyId, { departmentId: ops.id });
    const colleague = await t.as(await t.make.user(companyId, { employee }));
    const body = { code: 'NEW', name: 'New', parentId: ops.id };
    await colleague.post('/api/app/org/departments').send(body).expect(403);
    await colleague.patch(url(ops.id)).send({ name: 'Mine' }).expect(403);
    await colleague.post(url(warehouse.id, '/move')).send({ parentId: null }).expect(403);
    await colleague.post(url(warehouse.id, '/archive')).expect(403);
  });

  it('do not exist for another company', async () => {
    const other = (await t.make.company()).id;
    const stranger = await t.as(await t.make.user(other, { roles: ['company_admin'] }));
    const own = await t.make.department(other);
    expect((await stranger.get('/api/app/org/departments')).body.items).toHaveLength(1);
    await stranger.patch(url(ops.id)).send({ name: 'Mine' }).expect(404);
    await stranger.post(url(warehouse.id, '/archive')).expect(404);
    await stranger.post(url(own.id, '/move')).send({ parentId: ops.id }).expect(404);
    const body = { code: 'NEW', name: 'New', parentId: ops.id };
    await stranger.post('/api/app/org/departments').send(body).expect(404);
  });

  it('are created with a code that is unique in the company', async () => {
    const body = { code: ' cold-1 ', name: 'Cold store', parentId: warehouse.id };
    const res = await admin.post('/api/app/org/departments').send(body).expect(201);
    expect(res.body).toEqual({
      id: expect.any(String),
      parentId: warehouse.id,
      code: 'COLD-1',
      name: 'Cold store',
    });
    const again = await admin.post('/api/app/org/departments').send(body).expect(409);
    expect(again.body.code).toBe('code_taken');

    const other = (await t.make.company()).id;
    const elsewhere = await t.as(await t.make.user(other, { roles: ['company_admin'] }));
    await elsewhere
      .post('/api/app/org/departments')
      .send({ ...body, parentId: null })
      .expect(201);
  });

  it('can be renamed', async () => {
    const res = await admin.patch(url(finance.id)).send({ name: '  Money ' }).expect(200);
    expect(res.body.name).toBe('Money');
    await admin.patch(url(finance.id)).send({ name: '  ' }).expect(422);
  });

  it('can be moved, also to the top', async () => {
    await admin.post(url(finance.id, '/move')).send({ parentId: warehouse.id }).expect(200);
    expect(await tree()).toEqual([['Operations', [['Warehouse', ['Finance']]]]]);
    await admin.post(url(finance.id, '/move')).send({ parentId: null }).expect(200);
    expect(await tree()).toEqual(['Finance', ['Operations', ['Warehouse']]]);
  });

  it('leave an entry in the audit log when they move, and only then', async () => {
    const move = (parentId: string | null) =>
      admin.post(url(finance.id, '/move')).send({ parentId }).expect(200);
    await move(warehouse.id);
    await move(warehouse.id);
    await move(null);
    await admin.post(url(ops.id, '/move')).send({ parentId: warehouse.id }).expect(409);

    const entries = await t.prisma.auditEntry.findMany({ orderBy: { id: 'asc' } });
    const moved = { companyId, action: 'department.moved', targetId: finance.id };
    expect(entries).toMatchObject([
      { ...moved, details: { from: null, to: warehouse.id } },
      { ...moved, details: { from: warehouse.id, to: null } },
    ]);
  });

  it('cannot be moved into themselves or below themselves', async () => {
    const cold = await t.make.department(companyId, { parentId: warehouse.id });
    for (const parentId of [ops.id, warehouse.id, cold.id]) {
      const res = await admin.post(url(ops.id, '/move')).send({ parentId }).expect(409);
      expect(res.body.code).toBe('department_cycle');
    }
  });

  it('do not form a circle when two moves arrive together', async () => {
    const answers = await Promise.all([
      admin.post(url(ops.id, '/move')).send({ parentId: finance.id }),
      admin.post(url(finance.id, '/move')).send({ parentId: ops.id }),
    ]);
    expect(answers.map((res) => res.status).sort()).toEqual([200, 409]);
  });

  it('are not moved when someone else moved them a moment earlier', async () => {
    const res = await overtakenBy(
      t.prisma,
      (tx) => tx.department.update({ where: { id: warehouse.id }, data: { parentId: finance.id } }),
      () => admin.post(url(warehouse.id, '/move')).send({ parentId: null }),
    );
    expect([res.status, res.body.code]).toEqual([409, 'department_changed']);
    expect(await tree()).toEqual([['Finance', ['Warehouse']], 'Operations']);
  });

  describe('when archived', () => {
    it('must not have departments inside', async () => {
      const res = await admin.post(url(ops.id, '/archive')).expect(409);
      expect(res.body.code).toBe('department_has_children');
      await admin.post(url(warehouse.id, '/archive')).expect(204);
      await admin.post(url(ops.id, '/archive')).expect(204);
    });

    it('must not have people, including those who have yet to start', async () => {
      await t.make.employee(companyId, { departmentId: finance.id, startDate: '2099-01-05' });
      const res = await admin.post(url(finance.id, '/archive')).expect(409);
      expect(res.body.code).toBe('department_has_people');
    });

    it('may have had people in the past, or by mistake', async () => {
      await t.make.employee(companyId, { departmentId: finance.id, endDate: '2025-03-01' });
      const moved = await t.make.employee(companyId, { departmentId: ops.id });
      await t.prisma.jobAssignment.create({
        data: {
          companyId,
          employeeId: moved.id,
          departmentId: finance.id,
          positionId: (await t.make.position(companyId)).id,
          effectiveFrom: toDate('2024-01-01'),
          supersededAt: new Date(),
        },
      });
      await admin.post(url(finance.id, '/archive')).expect(204);
      // A second click must not turn into an error.
      await admin.post(url(finance.id, '/archive')).expect(204);
    });

    it('is not given to an HR partner at the same moment', async () => {
      const petra = await t.make.user(companyId);
      const res = await overtakenBy(
        t.prisma,
        async (tx) => {
          // Archiving takes this lock. The update alone takes a weaker one, which nobody waits for.
          await tx.$queryRaw`
            SELECT id FROM departments WHERE id = ${finance.id}::uuid FOR UPDATE`;
          await tx.department.update({
            where: { id: finance.id },
            data: { archivedAt: new Date() },
          });
        },
        () =>
          admin.put(`/api/app/users/${petra.id}/roles`).send({
            roles: ['hr_partner'],
            hrDepartmentIds: [finance.id],
            before: { roles: [] },
          }),
      );
      expect([res.status, res.body.code]).toEqual([409, 'department_archived']);
      expect(await t.prisma.hrPartnerDepartment.count()).toBe(0);
    });

    it('cannot be changed or used any more', async () => {
      await admin.post(url(finance.id, '/archive')).expect(204);
      const refused = [
        await admin.patch(url(finance.id)).send({ name: 'Back' }),
        await admin.post(url(finance.id, '/move')).send({ parentId: ops.id }),
        await admin.post(url(warehouse.id, '/move')).send({ parentId: finance.id }),
        await admin
          .post('/api/app/org/departments')
          .send({ code: 'NEW', name: 'New', parentId: finance.id }),
      ];
      expect(refused.map((res) => [res.status, res.body.code])).toEqual(
        refused.map(() => [409, 'department_archived']),
      );
    });
  });

  describe('for an HR partner', () => {
    it('can be changed inside the assigned departments', async () => {
      const partner = await partnerOf(ops.id);
      const created = await partner
        .post('/api/app/org/departments')
        .send({ code: 'DEL', name: 'Delivery', parentId: ops.id })
        .expect(201);
      await partner.patch(url(ops.id)).send({ name: 'Logistics' }).expect(200);
      await partner
        .post(url(created.body.id, '/move'))
        .send({ parentId: warehouse.id })
        .expect(200);
      await partner.post(url(created.body.id, '/archive')).expect(204);
      expect(await tree()).toEqual(['Finance', ['Logistics', ['Warehouse']]]);
    });

    it('cannot be changed outside of them', async () => {
      const partner = await partnerOf(warehouse.id);
      await partner.patch(url(ops.id)).send({ name: 'Mine' }).expect(403);
      await partner.post(url(finance.id, '/archive')).expect(403);
      // Their own department would disappear from Operations, which they do not look after.
      await partner.post(url(warehouse.id, '/archive')).expect(403);
      for (const parentId of [ops.id, null]) {
        const body = { code: 'NEW', name: 'New', parentId };
        await partner.post('/api/app/org/departments').send(body).expect(403);
      }
    });

    it('cannot be moved in from outside, out, or away from a parent they do not look after', async () => {
      const cold = await t.make.department(companyId, { parentId: warehouse.id });
      const partner = await partnerOf(warehouse.id, finance.id);
      const move = (id: string, parentId: string | null) =>
        partner.post(url(id, '/move')).send({ parentId });
      expect((await move(ops.id, finance.id)).status).toBe(403);
      expect((await move(cold.id, ops.id)).status).toBe(403);
      expect((await move(cold.id, null)).status).toBe(403);
      expect((await move(warehouse.id, finance.id)).status).toBe(403);
      expect((await move(cold.id, finance.id)).status).toBe(200);
    });

    it('cannot be changed by a former HR partner', async () => {
      const employee = await t.make.employee(companyId, { endDate: '2025-03-01' });
      const former = await t.as(
        await t.make.user(companyId, {
          employee,
          roles: ['hr_partner'],
          hrDepartmentIds: [warehouse.id],
        }),
      );
      await former.patch(url(warehouse.id)).send({ name: 'Mine' }).expect(403);
    });

    it('cannot be moved into their own, even by a company admin', async () => {
      const both = await t.as(
        await t.make.user(companyId, {
          roles: ['company_admin', 'hr_partner'],
          hrDepartmentIds: [warehouse.id],
        }),
      );
      const cold = await t.make.department(companyId, { parentId: warehouse.id });
      for (const parentId of [warehouse.id, cold.id, cold.id.toUpperCase()]) {
        const res = await both.post(url(finance.id, '/move')).send({ parentId }).expect(403);
        expect(res.body.code).toBe('own_departments');
      }
      // Anywhere else is fine, and someone else may do it.
      await both.post(url(finance.id, '/move')).send({ parentId: ops.id }).expect(200);
      await both.post(url(cold.id, '/move')).send({ parentId: null }).expect(200);
      await admin.post(url(finance.id, '/move')).send({ parentId: warehouse.id }).expect(200);
    });

    it('cannot be moved into their own while something else is moved into it', async () => {
      const cold = await t.make.department(companyId, { parentId: warehouse.id });
      const freezer = await t.make.department(companyId, { parentId: cold.id });
      const both = await t.as(
        await t.make.user(companyId, {
          roles: ['company_admin', 'hr_partner'],
          hrDepartmentIds: [warehouse.id],
        }),
      );
      const res = await overtakenBy(
        t.prisma,
        async (tx) => {
          await tx.department.update({ where: { id: cold.id }, data: { parentId: null } });
          await tx.department.update({
            where: { id: finance.id },
            data: { parentId: freezer.id },
          });
        },
        () => both.post(url(freezer.id, '/move')).send({ parentId: warehouse.id }),
      );
      expect([res.status, res.body.code]).toEqual([403, 'own_departments']);
    });
  });
});
