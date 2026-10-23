import { toDate, toDay, type Day } from '@crewledger/dates';
import type { AssignedRole, Employee } from '@crewledger/db';
import { CompensationService } from '../../src/modules/people';
import { Clock } from '../../src/platform/clock';
import { startApp, type TestApp } from '../app';

describe('leaving', () => {
  let t: TestApp;
  let companyId: string;
  let warehouse: { id: string };
  let hana: Employee;
  let petra: Employee;
  let admin: Awaited<ReturnType<TestApp['as']>>;

  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(() => t.stop());

  // Petra works for Hana, and gets a raise in January.
  beforeEach(async () => {
    await t.reset();
    itIs('2026-10-20');
    companyId = (await t.make.company()).id;
    warehouse = await t.make.department(companyId, { name: 'Warehouse' });
    hana = await t.make.employee(companyId, { firstName: 'Hana', lastName: 'Brook' });
    petra = await t.make.employee(companyId, {
      firstName: 'Petra',
      lastName: 'Vance',
      departmentId: warehouse.id,
      managerId: hana.id,
      annualSalaryMinor: 3_350_000,
    });
    admin = await withRoles(['company_admin']);
    await raise(3_600_000, '2027-01-01');
    itIs('2026-10-21');
  });
  afterEach(() => jest.restoreAllMocks());

  const itIs = (day: Day) =>
    jest.spyOn(t.app.get(Clock), 'now').mockReturnValue(new Date(`${day}T15:00:00Z`));
  const withRoles = async (
    roles: AssignedRole[],
    options: { hrDepartmentIds?: string[]; employee?: Employee } = {},
  ) => t.as(await t.make.user(companyId, { roles, ...options }));
  const raise = (
    amountMinor: number,
    effectiveFrom: Day,
    { effectiveTo = null, reason = '' }: { effectiveTo?: Day | null; reason?: string } = {},
  ) =>
    t.prisma.$transaction((tx) =>
      t.app.get(CompensationService).recordChange(tx, {
        companyId,
        employeeId: petra.id,
        payType: 'salaried',
        amountMinor,
        overtimeEligible: false,
        reason,
        effectiveFrom,
        effectiveTo,
        recordedBy: '0197a5b0-0000-7000-8000-000000000001',
      }),
    );
  const url = (id = petra.id) => `/api/app/employees/${id}/termination`;
  const leave = (client: typeof admin, endDate: Day, id = petra.id) =>
    client.post(url(id)).send({ endDate, reason: 'resigned' });
  const changeManager = (manager: Employee, effectiveFrom: Day, id = petra.id) =>
    admin
      .post(`/api/app/employees/${id}/manager-changes`)
      .send({ managerId: manager.id, effectiveFrom, effectiveTo: null })
      .expect(200);

  /** The current rows of Petra, as [first day, first day after]. */
  const rows = async () => {
    const query = {
      where: { employeeId: petra.id, supersededAt: null },
      orderBy: { effectiveFrom: 'asc' },
      select: { effectiveFrom: true, effectiveTo: true },
    } as const;
    const days = (found: { effectiveFrom: Date; effectiveTo: Date | null }[]) =>
      found.map((row) => [toDay(row.effectiveFrom), row.effectiveTo && toDay(row.effectiveTo)]);
    return {
      job: days(await t.prisma.jobAssignment.findMany(query)),
      manager: days(await t.prisma.managerAssignment.findMany(query)),
      pay: days(await t.prisma.compensationRecord.findMany(query)),
    };
  };
  const untouched = {
    job: [['2024-01-01', null]],
    manager: [['2024-01-01', null]],
    pay: [
      ['2024-01-01', '2027-01-01'],
      ['2027-01-01', null],
    ],
  };
  const ending = (day: Day) => ({
    job: [['2024-01-01', day]],
    manager: [['2024-01-01', day]],
    pay: [['2024-01-01', day]],
  });

  it('closes the job, the manager and the pay, and drops what was planned after it', async () => {
    const before = await t.prisma.outboxEvent.count();
    const res = await leave(admin, '2026-12-01').expect(200);
    expect(res.body).toMatchObject({
      status: 'active',
      private: { endDate: '2026-12-01', endReason: 'resigned' },
    });
    expect(await rows()).toEqual(ending('2026-12-01'));
    const events = await t.prisma.outboxEvent.findMany({ orderBy: { id: 'asc' }, skip: before });
    expect(events.map((event) => [event.type, event.payload])).toEqual([
      ['employee.terminated', { employeeId: petra.id }],
      ...['job.changed', 'compensation.changed'].map((type) => [
        type,
        { employeeId: petra.id, effectiveFrom: '2026-12-01', effectiveTo: null },
      ]),
    ]);
    const entries = await t.prisma.auditEntry.findMany({ where: { targetId: petra.id } });
    expect(entries.find((entry) => entry.action === 'employee.terminated')).toMatchObject({
      companyId,
      targetType: 'employee',
      details: { endDate: '2026-12-01' },
    });
  });

  it('may be recorded late, but not from before the first day or twice', async () => {
    const early = await leave(admin, '2024-01-01').expect(422);
    expect(early.body.code).toBe('ends_before_start');
    const res = await leave(admin, '2026-10-01').expect(200);
    expect(res.body.status).toBe('left');
    expect((await leave(admin, '2026-12-01').expect(409)).body.code).toBe('already_leaving');
    expect((await admin.delete(url()).expect(409)).body.code).toBe('already_left');
  });

  it('is refused while someone reports to them after that day, and says who', async () => {
    const res = await leave(admin, '2026-12-01', hana.id).expect(409);
    expect(res.body).toMatchObject({
      code: 'has_reports',
      detail: 'These people need another manager from 2026-12-01 on: Petra Vance',
      errors: [{ path: `reports.${petra.id}`, message: 'Petra Vance' }],
    });
    const owen = await t.make.employee(companyId);
    await changeManager(owen, '2026-12-02');
    await leave(admin, '2026-12-01', hana.id).expect(409);
    itIs('2026-10-22');
    await changeManager(owen, '2026-12-01');
    await leave(admin, '2026-12-01', hana.id).expect(200);
  });

  describe('undone', () => {
    const undo = () => admin.delete(url());

    it('brings back what was true and what was planned, without cutting anything', async () => {
      await leave(admin, '2026-12-01').expect(200);
      itIs('2026-11-30');
      const res = await undo().expect(200);
      expect(res.body.private).toMatchObject({ endDate: null, endReason: null });
      expect(await rows()).toEqual(untouched);
      expect(
        await t.prisma.outboxEvent.count({ where: { type: 'employee.termination_undone' } }),
      ).toBe(1);
      expect((await undo().expect(409)).body.code).toBe('not_leaving');
    });

    it('keeps what was decided in the meantime', async () => {
      const owen = await t.make.employee(companyId, { firstName: 'Owen' });
      await leave(admin, '2026-12-01').expect(200);
      itIs('2026-10-22');
      await changeManager(owen, '2026-11-01');
      itIs('2026-10-23');
      await undo().expect(200);
      expect((await rows()).manager).toEqual([
        ['2024-01-01', '2026-11-01'],
        ['2026-11-01', null],
      ]);
      const last = await t.prisma.managerAssignment.findFirstOrThrow({
        where: { employeeId: petra.id, supersededAt: null, effectiveTo: null },
      });
      expect(last.managerId).toBe(owen.id);
    });

    describe('after the pay was changed for the last weeks', () => {
      const pay = async () => {
        const [start, end] = ['2026-11-15', '2027-02-01'];
        const rates = await t.app
          .get(CompensationService)
          .ratesBetween(companyId, [petra.id], start, end);
        return rates.get(petra.id)!.map(({ from, amountMinor }) => [from, amountMinor]);
      };
      const notRestored = async () => {
        const entry = await t.prisma.auditEntry.findFirstOrThrow({
          where: { targetId: petra.id, action: 'employee.termination_undone' },
        });
        expect(JSON.stringify(entry)).not.toMatch(/3600000|4000000/);
        return (entry.details as { notRestored: unknown }).notRestored;
      };
      const nothing = { job: [], manager: [], compensation: [] };
      beforeEach(async () => {
        await leave(admin, '2026-12-01').expect(200);
        itIs('2026-10-22');
      });

      it('goes on with a counter-offer, and says which raise is gone', async () => {
        await raise(4_000_000, '2026-11-01');
        await undo().expect(200);
        expect(await pay()).toEqual([['2026-11-15', 4_000_000]]);
        expect((await rows()).pay).toEqual([
          ['2024-01-01', '2026-11-01'],
          ['2026-11-01', null],
        ]);
        expect(await notRestored()).toEqual({ ...nothing, compensation: ['2027-01-01'] });
      });

      it('goes back to the plan when it was only meant until the end date', async () => {
        await raise(4_000_000, '2026-11-01', { effectiveTo: '2026-12-01' });
        await undo().expect(200);
        expect(await pay()).toEqual([
          ['2026-11-15', 4_000_000],
          ['2026-12-01', 3_350_000],
          ['2027-01-01', 3_600_000],
        ]);
        expect(await notRestored()).toEqual(nothing);
      });

      it('goes on with a counter-offer after something that was meant until the end date', async () => {
        await raise(4_000_000, '2026-11-01');
        itIs('2026-10-23');
        await raise(4_200_000, '2026-11-20', { effectiveTo: '2026-12-01' });
        await undo().expect(200);
        expect(await pay()).toEqual([
          ['2026-11-15', 4_000_000],
          ['2026-11-20', 4_200_000],
          ['2026-12-01', 4_000_000],
        ]);
        expect(await notRestored()).toEqual({ ...nothing, compensation: ['2027-01-01'] });
      });

      it('keeps the raise when only the reason is new', async () => {
        await raise(3_350_000, '2026-11-01', { reason: 'Agreed again' });
        await undo().expect(200);
        expect(await pay()).toEqual([
          ['2026-11-15', 3_350_000],
          ['2027-01-01', 3_600_000],
        ]);
        expect(await notRestored()).toEqual(nothing);
      });
    });

    it('goes on with a new job, unless it was only meant until the end date', async () => {
      const { departmentId, positionId } = await t.prisma.jobAssignment.findFirstOrThrow({
        where: { employeeId: petra.id },
      });
      const job = { departmentId, positionId, employmentType: 'part_time' };
      const changeHours = (weeklyMinutes: number, effectiveTo: Day | null) =>
        admin
          .post(`/api/app/employees/${petra.id}/job-changes`)
          .send({ ...job, weeklyMinutes, effectiveFrom: '2026-11-01', effectiveTo })
          .expect(200);
      const hours = async () => {
        const jobs = await t.prisma.jobAssignment.findMany({
          where: { employeeId: petra.id, supersededAt: null },
          orderBy: { effectiveFrom: 'asc' },
        });
        return jobs.map((row) => [toDay(row.effectiveFrom), row.weeklyMinutes]);
      };
      await leave(admin, '2026-12-01').expect(200);
      itIs('2026-10-22');
      await changeHours(1_200, '2026-12-01');
      await undo().expect(200);
      const after = [
        ['2024-01-01', 2_400],
        ['2026-11-01', 1_200],
      ];
      expect(await hours()).toEqual([...after, ['2026-12-01', 2_400]]);

      itIs('2026-10-23');
      await leave(admin, '2026-12-01').expect(200);
      itIs('2026-10-24');
      await changeHours(1_800, null);
      await undo().expect(200);
      expect(await hours()).toEqual([after[0], ['2026-11-01', 1_800]]);
    });

    it('goes on with a first manager who was given in the last weeks', async () => {
      const lone = await t.make.employee(companyId);
      await leave(admin, '2026-12-01', lone.id).expect(200);
      itIs('2026-10-22');
      await changeManager(hana, '2026-11-01', lone.id);
      await admin.delete(url(lone.id)).expect(200);
      const manager = await t.prisma.managerAssignment.findFirstOrThrow({
        where: { employeeId: lone.id, supersededAt: null },
      });
      expect(manager).toMatchObject({ managerId: hana.id, effectiveTo: null });
    });

    it('is not possible from the end date on', async () => {
      await leave(admin, '2026-12-01').expect(200);
      itIs('2026-12-01');
      expect((await undo().expect(409)).body.code).toBe('already_left');
      expect(await rows()).toEqual(ending('2026-12-01'));
    });

    it('is not possible after midnight, also when the request came in before it', async () => {
      await leave(admin, '2026-12-01').expect(200);
      itIs('2026-12-01').mockReturnValueOnce(new Date('2026-11-30T23:59:59Z'));
      expect((await undo().expect(409)).body.code).toBe('already_left');
    });

    it('needs the manager to be there, or another one until the last day', async () => {
      await leave(admin, '2026-12-01').expect(200);
      await leave(admin, '2027-02-01', hana.id).expect(200);
      itIs('2026-10-22');
      expect((await undo().expect(422)).body.code).toBe('manager_not_employed');
      expect(await rows()).toEqual(ending('2026-12-01'));
      await changeManager(await t.make.employee(companyId), '2026-10-22');
      await undo().expect(200);
    });

    it('does not bring someone back to a department that was archived since', async () => {
      const annex = await t.make.department(companyId);
      const { positionId } = await t.prisma.jobAssignment.findFirstOrThrow({
        where: { employeeId: petra.id },
      });
      await admin
        .post(`/api/app/employees/${petra.id}/job-changes`)
        .send({
          effectiveFrom: '2027-03-01',
          effectiveTo: null,
          departmentId: annex.id,
          positionId,
          employmentType: 'full_time',
          weeklyMinutes: 2_400,
        })
        .expect(200);
      itIs('2026-10-22');
      await leave(admin, '2026-12-01').expect(200);
      await admin.post(`/api/app/org/departments/${annex.id}/archive`).expect(204);
      expect((await undo().expect(409)).body.code).toBe('department_archived');
    });
  });

  it('is recorded and taken back by someone else', async () => {
    const own = await withRoles(['company_admin'], { employee: petra });
    expect((await leave(own, '2026-12-01').expect(403)).body.code).toBe('own_employment');
    await leave(admin, '2026-12-01').expect(200);
    expect((await own.delete(url()).expect(403)).body.code).toBe('own_employment');
    const { body } = await own.get(`/api/app/employees/${petra.id}`).expect(200);
    expect(body.private.endDate).toBe('2026-12-01');
    expect(body.private).not.toHaveProperty('endReason');
  });

  it('is refused for the last company admin', async () => {
    const partner = await withRoles(['hr_partner'], { hrDepartmentIds: [warehouse.id] });
    await withRoles(['company_admin'], { employee: petra });
    await t.prisma.userRole.deleteMany({
      where: { role: 'company_admin', user: { employeeId: null } },
    });
    const res = await leave(partner, '2026-12-01').expect(409);
    expect(res.body.code).toBe('last_company_admin');
    // Someone who leaves later does not help, because then nobody is left after that.
    const ines = await t.make.employee(companyId, { endDate: '2026-12-31' });
    await withRoles(['company_admin'], { employee: ines });
    await leave(partner, '2026-12-01').expect(409);
    const { id } = await t.make.employee(companyId, { departmentId: warehouse.id });
    await leave(partner, '2026-12-01', id).expect(200);
    await withRoles(['company_admin'], { employee: hana });
    await leave(partner, '2026-12-01').expect(200);
  });

  it('is known to the person and to HR, and not to colleagues or the manager', async () => {
    await leave(admin, '2026-12-01').expect(200);
    const get = async (client: typeof admin) =>
      (await client.get(`/api/app/employees/${petra.id}`).expect(200)).body;

    const own = await get(await withRoles([], { employee: petra }));
    expect(own.private.endDate).toBe('2026-12-01');
    expect(own.private).not.toHaveProperty('endReason');
    const partner = await withRoles(['hr_partner'], { hrDepartmentIds: [warehouse.id] });
    expect((await get(partner)).private.endReason).toBe('resigned');

    const manager = await withRoles([], { employee: hana });
    expect(await get(manager)).toMatchObject({ status: 'active' });
    expect(await get(manager)).not.toHaveProperty('private');
    for (const kind of ['job', 'compensation']) {
      const history = await manager
        .get(`/api/app/employees/${petra.id}/history`)
        .query({ kind })
        .expect(200);
      expect(history.text).not.toContain('2026-12-01');
    }
  });

  it('is recorded by those who may, in their own company', async () => {
    const elsewhere = await t.make.department(companyId);
    for (const client of [
      await withRoles([], { employee: hana }),
      await withRoles(['payroll_admin']),
      await withRoles(['hr_partner'], { hrDepartmentIds: [elsewhere.id] }),
    ]) {
      await leave(client, '2026-12-01').expect(403);
      await client.delete(url()).expect(403);
    }
    const other = (await t.make.company()).id;
    const stranger = await t.as(await t.make.user(other, { roles: ['company_admin'] }));
    await leave(stranger, '2026-12-01').expect(404);
    await stranger.delete(url()).expect(404);
    await admin.post(url()).send({ endDate: '2026-12-01', reason: 'bored' }).expect(422);
  });

  it('leaves someone with their own profile and nothing else', async () => {
    const former = await withRoles(['hr_partner'], {
      employee: petra,
      hrDepartmentIds: [warehouse.id],
    });
    await former.get('/api/app/org/chart').expect(200);
    await leave(admin, '2026-10-21').expect(200);

    const { body: me } = await former.get('/api/app/me').expect(200);
    expect(me.roles).toEqual(['former_employee']);
    const own = await former.get(`/api/app/employees/${petra.id}`).expect(200);
    expect(own.body).toMatchObject({ status: 'left', isSelf: true, canUpdateContact: false });
    expect(own.body.private.endDate).toBe('2026-10-21');
    const list = await former.get('/api/app/employees').expect(200);
    expect(list.body.items.map((one: { id: string }) => one.id)).toEqual([petra.id]);
    await former.get(`/api/app/employees/${hana.id}`).expect(403);
    await former.get('/api/app/org/chart').expect(403);
    await former.get('/api/app/org/departments').expect(403);
    await former.patch('/api/app/me/contact').send({ phone: null }).expect(403);
  });

  it('does not leave an open row behind for a job that was planned', async () => {
    await leave(admin, '2027-01-01').expect(200);
    expect((await rows()).pay).toEqual([['2024-01-01', '2027-01-01']]);
    const open = await t.prisma.compensationRecord.count({
      where: { supersededAt: null, effectiveFrom: { gte: toDate('2027-01-01') } },
    });
    expect(open).toBe(0);
  });
});
