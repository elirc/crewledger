import type { Hire } from '@crewledger/contracts';
import { toDate } from '@crewledger/dates';
import type { AssignedRole, Employee } from '@crewledger/db';
import { CompensationService } from '../../src/modules/people';
import { Clock } from '../../src/platform/clock';
import { startApp, type TestApp } from '../app';

const today = '2026-10-20';

describe('hiring', () => {
  let t: TestApp;
  let companyId: string;
  let warehouse: { id: string };
  let picker: { id: string };
  let hana: Employee;
  let admin: Awaited<ReturnType<TestApp['as']>>;

  beforeAll(async () => {
    t = await startApp();
    // Two requests at the same time need a server that stays open between them.
    await t.app.listen(0);
  });
  afterAll(() => t.stop());

  beforeEach(async () => {
    await t.reset();
    jest.spyOn(t.app.get(Clock), 'now').mockReturnValue(new Date(`${today}T15:00:00Z`));
    companyId = (await t.make.company()).id;
    warehouse = await t.make.department(companyId, { name: 'Warehouse' });
    picker = await t.make.position(companyId, 'Picker');
    hana = await t.make.employee(companyId, { firstName: 'Hana', lastName: 'Brook' });
    admin = await withRoles(['company_admin']);
  });
  afterEach(() => jest.restoreAllMocks());

  const withRoles = async (
    roles: AssignedRole[],
    options: { hrDepartmentIds?: string[]; employee?: Employee } = {},
  ) => t.as(await t.make.user(companyId, { roles, ...options }));
  const petra = (change: Partial<Hire> = {}): Hire => ({
    firstName: 'Petra',
    lastName: 'Vance',
    workEmail: 'petra@test.example',
    birthDate: '1990-04-02',
    nationalId: 'FAKE-ID-00001234',
    startDate: '2026-11-02',
    job: {
      departmentId: warehouse.id,
      positionId: picker.id,
      employmentType: 'full_time',
      weeklyMinutes: 2_400,
    },
    managerId: hana.id,
    compensation: { payType: 'salaried', amountMinor: 3_350_000, overtimeEligible: true },
    createAccount: false,
    ...change,
  });
  const hire = (client: typeof admin, change: Partial<Hire> = {}) =>
    client.post('/api/app/employees').send(petra(change));

  it('records the person, the job, the manager and the pay from the first day', async () => {
    const res = await hire(admin).expect(201);
    expect(res.body).toMatchObject({
      firstName: 'Petra',
      workEmail: 'petra@test.example',
      status: 'starting',
      startDate: '2026-11-02',
      departmentName: 'Warehouse',
      positionTitle: 'Picker',
      manager: { id: hana.id },
      private: { birthDate: '1990-04-02', nationalId: '************1234', endDate: null },
    });
    const [id, from, to] = [res.body.id, '2026-11-01', '2026-12-01'];
    const rates = await t.app.get(CompensationService).ratesBetween(companyId, [id], from, to);
    expect(rates.get(id)).toEqual([
      {
        from: '2026-11-02',
        to: '2026-12-01',
        payType: 'salaried',
        amountMinor: 3_350_000,
        overtimeEligible: true,
      },
    ]);
    expect(await t.prisma.user.count({ where: { employeeId: id } })).toBe(0);
    const events = await t.prisma.outboxEvent.findMany({ orderBy: { type: 'asc' } });
    expect(events.map((event) => event.type)).toEqual([
      'compensation.changed',
      'employee.hired',
      'job.changed',
    ]);
    expect(events[1]!.payload).toEqual({ employeeId: id });
    const entries = await t.prisma.auditEntry.findMany({ where: { companyId, targetId: id } });
    expect(entries.map((entry) => entry.action).sort()).toEqual([
      'compensation.changed',
      'employee.hired',
    ]);
    expect(JSON.stringify(entries)).not.toMatch(/3350000|FAKE-ID/);
  });

  it('gives out the next number, also when two people are hired together', async () => {
    const number = async (employee: Employee, value: string) =>
      t.prisma.employee.update({ where: { id: employee.id }, data: { number: value } });
    await number(hana, 'F0099');
    await number(await t.make.employee(companyId), 'F0012');
    await number(await t.make.employee((await t.make.company()).id), 'F0500');
    const answers = await Promise.all([
      hire(admin, { workEmail: 'one@test.example' }),
      hire(admin, { workEmail: 'two@test.example' }),
    ]);
    expect(answers.map((res) => res.body.number).sort()).toEqual(['F0100', 'F0101']);
  });

  it('can come with an account', async () => {
    const { body } = await hire(admin, { createAccount: true }).expect(201);
    const user = await t.prisma.user.findFirstOrThrow({ where: { employeeId: body.id } });
    expect(user).toMatchObject({
      companyId,
      email: 'petra@test.example',
      displayName: 'Petra Vance',
      passwordHash: null,
    });
  });

  it('leaves nothing behind when a part of it is refused', async () => {
    await t.prisma.user.create({ data: { email: 'petra@test.example', displayName: 'Other' } });
    const closed = await t.make.department(companyId);
    await admin.post(`/api/app/org/departments/${closed.id}/archive`).expect(204);
    const leaving = await t.make.employee(companyId, { endDate: '2026-12-01' });
    const { job } = petra();
    const before = await t.prisma.employee.count();
    for (const [change, status, code] of [
      [{ createAccount: true }, 409, 'account_exists'],
      [{ job: { ...job, departmentId: closed.id } }, 409, 'department_archived'],
      [{ managerId: leaving.id }, 422, 'manager_not_employed'],
      [{ workEmail: hana.workEmail.toUpperCase() }, 409, 'work_email_taken'],
      [{ compensation: { ...petra().compensation, amountMinor: 0 } }, 422, 'validation_failed'],
      [{ compensation: { ...petra().compensation, amountMinor: 9.5 } }, 422, 'validation_failed'],
      [{ nationalId: '123-45-678' }, 422, 'validation_failed'],
    ] as const) {
      const res = await hire(admin, change);
      expect([res.status, res.body.code]).toEqual([status, code]);
      const isAddress = ['account_exists', 'work_email_taken'].includes(code);
      if (isAddress) expect(res.body.errors).toMatchObject([{ path: 'workEmail' }]);
    }
    expect(await t.prisma.employee.count()).toBe(before);
    expect(await t.prisma.outboxEvent.count()).toBe(0);
  });

  it('is for HR partners in their own departments, and for company admins', async () => {
    const elsewhere = await t.make.department(companyId);
    const partner = await withRoles(['hr_partner'], { hrDepartmentIds: [warehouse.id] });
    await hire(partner).expect(201);
    const workEmail = 'another@test.example';
    const job = { ...petra().job, departmentId: elsewhere.id };
    await hire(partner, { workEmail, job }).expect(403);
    const others = [await withRoles([], { employee: hana }), await withRoles(['payroll_admin'])];
    for (const client of others) await hire(client, { workEmail }).expect(403);
    await t.http().post('/api/app/employees').send(petra()).expect(401);
  });

  it('cannot reach another company, or put someone into your own line', async () => {
    const other = (await t.make.company()).id;
    const stranger = await t.as(await t.make.user(other, { roles: ['company_admin'] }));
    await hire(stranger).expect(404);
    const boss = await t.make.employee(companyId);
    const res = await hire(await withRoles(['company_admin'], { employee: boss }), {
      managerId: boss.id,
    });
    expect([res.status, res.body.code]).toEqual([403, 'own_reporting_line']);
  });

  describe('someone who has not started', () => {
    let id: string;
    let colleague: typeof admin;
    beforeEach(async () => {
      id = (await hire(admin).expect(201)).body.id;
      colleague = await withRoles([], { employee: await t.make.employee(companyId) });
    });
    const isListed = async (client: typeof admin) => {
      const res = await client.get('/api/app/employees').query({ q: 'Petra' }).expect(200);
      return res.body.items.length === 1;
    };

    it('is there for HR, payroll and the manager they will have, and not for others', async () => {
      const partner = await withRoles(['hr_partner'], { hrDepartmentIds: [warehouse.id] });
      const manager = await withRoles([], { employee: hana });
      for (const client of [admin, partner, manager, await withRoles(['payroll_admin'])]) {
        expect(await isListed(client)).toBe(true);
        await client.get(`/api/app/employees/${id}`).expect(200);
      }
      const elsewhere = await t.make.department(companyId);
      const otherPartner = await withRoles(['hr_partner'], { hrDepartmentIds: [elsewhere.id] });
      for (const client of [colleague, otherPartner]) {
        expect(await isListed(client)).toBe(false);
        await client.get(`/api/app/employees/${id}`).expect(403);
        await client.get(`/api/app/employees/${id}/history`).query({ kind: 'job' }).expect(403);
      }
    });

    it('is there for everyone from the first day', async () => {
      const chart = async () =>
        (await colleague.get('/api/app/org/chart').query({ managerId: hana.id }).expect(200)).body
          .items.length;
      jest.spyOn(t.app.get(Clock), 'now').mockReturnValue(new Date('2026-11-01T15:00:00Z'));
      expect([await isListed(colleague), await chart()]).toEqual([false, 0]);
      jest.spyOn(t.app.get(Clock), 'now').mockReturnValue(new Date('2026-11-02T15:00:00Z'));
      expect([await isListed(colleague), await chart()]).toEqual([true, 1]);
    });

    it('does not show the manager more than the public part', async () => {
      const manager = await withRoles([], { employee: hana });
      const res = await manager.get(`/api/app/employees/${id}`).expect(200);
      expect(res.body).not.toHaveProperty('private');
      await manager
        .get(`/api/app/employees/${id}/history`)
        .query({ kind: 'compensation' })
        .expect(403);
    });
  });

  it('can be entered after the first day', async () => {
    const { body } = await hire(admin, { startDate: '2026-10-05' }).expect(201);
    expect(body.status).toBe('active');
    const job = await t.prisma.jobAssignment.findFirstOrThrow({ where: { employeeId: body.id } });
    expect(job.effectiveFrom).toEqual(toDate('2026-10-05'));
  });
});
