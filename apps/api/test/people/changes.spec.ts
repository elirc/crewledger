import type { EmployeeHistory } from '@crewledger/contracts';
import { toDate, toDay } from '@crewledger/dates';
import type { AssignedRole, Employee } from '@crewledger/db';
import { Clock } from '../../src/platform/clock';
import { startApp, type TestApp } from '../app';
import { overtakenBy } from '../overtaken';

type JobHistory = Extract<EmployeeHistory, { kind: 'job' }>;

describe('changes to job and manager', () => {
  let t: TestApp;
  let companyId: string;
  let ops: { id: string };
  let warehouse: { id: string };
  let finance: { id: string };
  let picker: { id: string };
  let hana: Employee;
  let petra: Employee;
  let admin: Awaited<ReturnType<TestApp['as']>>;

  beforeAll(async () => {
    t = await startApp();
    // Two requests at the same time need a server that stays open between them.
    await t.app.listen(0);
  });
  afterAll(() => t.stop());

  // Operations > Warehouse, and Finance beside them. Petra works for Hana in the warehouse.
  beforeEach(async () => {
    await t.reset();
    jest.spyOn(t.app.get(Clock), 'now').mockReturnValue(new Date('2026-10-13T15:00:00Z'));
    companyId = (await t.make.company()).id;
    ops = await t.make.department(companyId, { name: 'Operations' });
    warehouse = await t.make.department(companyId, { name: 'Warehouse', parentId: ops.id });
    finance = await t.make.department(companyId, { name: 'Finance' });
    picker = await t.make.position(companyId, 'Picker');
    const job = { departmentId: warehouse.id, positionId: picker.id };
    hana = await t.make.employee(companyId, { ...job, firstName: 'Hana' });
    petra = await t.make.employee(companyId, { ...job, firstName: 'Petra', managerId: hana.id });
    admin = await withRoles(['company_admin']);
  });
  afterEach(() => jest.restoreAllMocks());

  const withRoles = async (
    roles: AssignedRole[],
    options: { hrDepartmentIds?: string[]; employee?: Employee } = {},
  ) => t.as(await t.make.user(companyId, { roles, ...options }));
  const today = '2026-10-13';

  /** Changes the job of Petra from today on, unless you say otherwise. */
  const changeJob = (client: typeof admin, change: Record<string, unknown>, id = petra.id) =>
    client.post(`/api/app/employees/${id}/job-changes`).send({
      effectiveFrom: today,
      effectiveTo: null,
      departmentId: warehouse.id,
      positionId: picker.id,
      employmentType: 'full_time',
      weeklyMinutes: 2_400,
      ...change,
    });
  const changeManager = (
    client: typeof admin,
    employee: Employee,
    manager: Employee | null,
    [effectiveFrom, effectiveTo]: [string, string | null] = [today, null],
  ) =>
    client
      .post(`/api/app/employees/${employee.id}/manager-changes`)
      .send({ managerId: manager?.id ?? null, effectiveFrom, effectiveTo });

  describe('a job', () => {
    const departments = (body: JobHistory) =>
      body.items.map((job) => [job.department.name, job.effectiveFrom, job.effectiveTo]);

    it('changes from a day on, or for some days, and is announced', async () => {
      const move = { departmentId: finance.id, effectiveFrom: '2026-11-01' };
      const res = await changeJob(admin, move).expect(200);
      expect(departments(res.body)).toEqual([
        ['Finance', '2026-11-01', null],
        ['Warehouse', '2024-01-01', '2026-11-01'],
      ]);
      const event = await t.prisma.outboxEvent.findFirstOrThrow({ where: { type: 'job.changed' } });
      expect(event).toMatchObject({
        companyId,
        payload: { employeeId: petra.id, effectiveFrom: '2026-11-01', effectiveTo: null },
      });

      const loan = { departmentId: ops.id, effectiveFrom: '2025-03-01', effectiveTo: '2025-04-01' };
      expect(departments((await changeJob(admin, loan).expect(200)).body)).toEqual([
        ['Finance', '2026-11-01', null],
        ['Warehouse', '2025-04-01', '2026-11-01'],
        ['Operations', '2025-03-01', '2025-04-01'],
        ['Warehouse', '2024-01-01', '2025-03-01'],
      ]);
    });

    it('says who recorded it, and is not announced when nothing is different', async () => {
      const partner = await t.make.user(companyId, {
        roles: ['hr_partner'],
        hrDepartmentIds: [ops.id],
      });
      await changeJob(await t.as(partner), { weeklyMinutes: 1_200 }).expect(200);
      await changeJob(admin, { weeklyMinutes: 1_200 }).expect(200);
      expect(await t.prisma.outboxEvent.count({ where: { type: 'job.changed' } })).toBe(1);
      expect(await t.prisma.auditEntry.findMany()).toMatchObject([
        {
          companyId,
          actorId: partner.id,
          action: 'job.changed',
          targetId: petra.id,
          details: { effectiveFrom: today, weeklyMinutes: 1_200 },
        },
      ]);
      const rows = await t.prisma.jobAssignment.findMany({
        where: { employeeId: petra.id, supersededAt: null },
      });
      expect(rows.map((row) => row.recordedBy)).toEqual([partner.id, partner.id]);
    });

    it('is refused on days that cannot be right', async () => {
      const outside = await changeJob(admin, { effectiveFrom: '2023-12-31' }).expect(422);
      expect(outside.body.code).toBe('outside_employment');
      for (const change of [
        { effectiveTo: today },
        { effectiveTo: '2026-01-01' },
        { effectiveTo: undefined },
        { weeklyMinutes: 0 },
      ]) {
        const res = await changeJob(admin, change).expect(422);
        expect(res.body.code).toBe('validation_failed');
      }
    });

    it('cannot be somewhere that is archived', async () => {
      await admin.post(`/api/app/org/departments/${finance.id}/archive`).expect(204);
      const driver = await t.make.position(companyId, 'Driver');
      await admin.post(`/api/app/org/positions/${driver.id}/archive`).expect(204);
      const department = await changeJob(admin, { departmentId: finance.id }).expect(409);
      expect(department.body.code).toBe('department_archived');
      const position = await changeJob(admin, { positionId: driver.id }).expect(409);
      expect(position.body.code).toBe('position_archived');
    });

    it('can keep a position that was archived in the meantime', async () => {
      await admin.post(`/api/app/org/positions/${picker.id}/archive`).expect(204);
      await changeJob(admin, { weeklyMinutes: 1_200 }).expect(200);
    });

    it('waits for a department that is being archived', async () => {
      const res = await overtakenBy(
        t.prisma,
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM departments WHERE id = ${finance.id}::uuid FOR UPDATE`;
          await tx.department.update({
            where: { id: finance.id },
            data: { archivedAt: new Date() },
          });
        },
        () => changeJob(admin, { departmentId: finance.id }),
      );
      expect([res.status, res.body.code]).toEqual([409, 'department_archived']);
    });

    it('is changed by HR partners inside their departments only', async () => {
      const partner = await withRoles(['hr_partner'], { hrDepartmentIds: [ops.id] });
      await changeJob(partner, { departmentId: ops.id }).expect(200);
      await changeJob(partner, { departmentId: finance.id }).expect(403);
      const elsewhere = await withRoles(['hr_partner'], { hrDepartmentIds: [finance.id] });
      await changeJob(elsewhere, { departmentId: finance.id }).expect(403);
    });

    it('cannot bring someone into your own departments, even as a company admin', async () => {
      const both = await withRoles(['company_admin', 'hr_partner'], {
        hrDepartmentIds: [finance.id],
      });
      for (const departmentId of [finance.id, finance.id.toUpperCase()]) {
        const res = await changeJob(both, { departmentId }).expect(403);
        expect(res.body.code).toBe('own_departments');
      }
      await changeJob(both, { departmentId: ops.id }).expect(200);
      await changeJob(admin, { departmentId: finance.id }).expect(200);
    });

    it('cannot keep someone in your own departments longer than planned', async () => {
      const partner = await withRoles(['hr_partner'], { hrDepartmentIds: [warehouse.id] });
      const move = { departmentId: finance.id, effectiveFrom: '2026-12-01' };
      await changeJob(admin, move).expect(200);
      const res = await changeJob(partner, { weeklyMinutes: 1_200 }).expect(403);
      expect(res.body.code).toBe('own_departments');
      await changeJob(partner, { weeklyMinutes: 1_200, effectiveTo: '2026-12-01' }).expect(200);
    });
  });

  describe('a manager', () => {
    let owen: Employee;
    let marta: Employee;

    // Petra > Hana > Marta. Owen is on his own.
    beforeEach(async () => {
      marta = await t.make.employee(companyId, { firstName: 'Marta' });
      owen = await t.make.employee(companyId, { firstName: 'Owen' });
      await changeManager(admin, hana, marta, ['2024-01-01', null]).expect(200);
    });
    const code = (res: { status: number; body: { code: string } }) => [res.status, res.body.code];

    it('changes from a day on, and can be taken away', async () => {
      const res = await changeManager(admin, petra, owen).expect(200);
      expect(res.body.items).toMatchObject([
        { manager: { id: owen.id }, effectiveFrom: today, effectiveTo: null },
        { manager: { id: hana.id }, effectiveFrom: '2024-01-01', effectiveTo: today },
      ]);
      const gone = await changeManager(admin, petra, null, ['2024-01-01', null]).expect(200);
      expect(gone.body.items).toEqual([]);
    });

    it('cannot report to someone below them, also not further down', async () => {
      const cycle = [409, 'reporting_cycle'];
      expect(code(await changeManager(admin, petra, petra))).toEqual(cycle);
      expect(code(await changeManager(admin, hana, petra))).toEqual(cycle);
      expect(code(await changeManager(admin, marta, petra))).toEqual(cycle);
    });

    it('cannot report to someone who will be below them later', async () => {
      await changeManager(admin, owen, petra, ['2026-12-01', null]).expect(200);
      expect(code(await changeManager(admin, petra, owen))).toEqual([409, 'reporting_cycle']);
      await changeManager(admin, petra, owen, [today, '2026-12-01']).expect(200);
    });

    it('does not form a circle when two changes arrive together', async () => {
      const lone = await t.make.employee(companyId);
      const answers = await Promise.all([
        changeManager(admin, owen, lone),
        changeManager(admin, lone, owen),
      ]);
      expect(answers.map((res) => res.status).sort()).toEqual([200, 409]);
    });

    it('has to be employed on all of the days', async () => {
      const leaving = await t.make.employee(companyId, { endDate: '2026-12-01' });
      const starting = await t.make.employee(companyId, { startDate: '2026-11-02' });
      for (const manager of [leaving, starting]) {
        const res = await changeManager(admin, petra, manager);
        expect(code(res)).toEqual([422, 'manager_not_employed']);
      }
      await changeManager(admin, petra, starting, ['2026-12-01', null]).expect(200);
      await changeManager(admin, petra, leaving, [today, '2026-12-01']).expect(200);
    });

    describe('who is the one making the change', () => {
      const own = [403, 'own_reporting_line'];
      let client: typeof admin;
      beforeEach(async () => {
        client = await withRoles(['company_admin'], { employee: marta });
      });

      it('cannot bring someone into their own line, directly or further down', async () => {
        for (const manager of [marta, hana, petra]) {
          expect(code(await changeManager(client, owen, manager))).toEqual(own);
        }
        await changeManager(admin, owen, petra).expect(200);
      });

      it('can move people around inside it, and out of it', async () => {
        await changeManager(client, petra, marta).expect(200);
        await changeManager(client, petra, owen).expect(200);
      });

      it('cannot bring someone in on a later day', async () => {
        const other = await t.make.employee(companyId);
        await changeManager(admin, other, marta, ['2026-12-01', null]).expect(200);
        expect(code(await changeManager(client, owen, other))).toEqual(own);
        await changeManager(client, owen, other, [today, '2026-12-01']).expect(200);
        // Petra is in the line until December, and must not stay longer.
        await changeManager(admin, petra, owen, ['2026-12-01', null]).expect(200);
        expect(code(await changeManager(client, petra, marta))).toEqual(own);
        await changeManager(client, petra, marta, [today, '2026-12-01']).expect(200);
      });
    });
  });

  it('need employee.update, and do not reach another company', async () => {
    const colleague = await withRoles([], { employee: petra });
    const manager = await withRoles([], { employee: hana });
    for (const client of [colleague, manager, await withRoles(['payroll_admin'])]) {
      await changeJob(client, {}).expect(403);
      await changeManager(client, petra, null).expect(403);
    }
    const other = (await t.make.company()).id;
    const stranger = await t.as(await t.make.user(other, { roles: ['company_admin'] }));
    await changeJob(stranger, {}).expect(404);
    await changeManager(stranger, petra, null).expect(404);

    const foreign = await t.make.employee(other);
    const { departmentId, positionId } = await t.prisma.jobAssignment.findFirstOrThrow({
      where: { employeeId: foreign.id },
    });
    await changeJob(admin, { departmentId }).expect(404);
    await changeJob(admin, { positionId }).expect(404);
    await changeManager(admin, petra, foreign).expect(404);
  });

  it('stop on the last day of someone who is leaving', async () => {
    const endDate = toDate('2026-12-01');
    await t.prisma.employee.update({ where: { id: petra.id }, data: { endDate } });
    await t.prisma.jobAssignment.updateMany({
      where: { employeeId: petra.id },
      data: { effectiveTo: endDate },
    });
    await changeJob(admin, { weeklyMinutes: 1_200 }).expect(200);
    const last = await t.prisma.jobAssignment.findFirstOrThrow({
      where: { employeeId: petra.id, supersededAt: null, weeklyMinutes: 1_200 },
    });
    expect(toDay(last.effectiveTo!)).toBe('2026-12-01');
  });
});
