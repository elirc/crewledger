import type { AssignedRole, Employee } from '@crewledger/db';
import { CompensationService, PeopleService } from '../../src/modules/people';
import { Clock } from '../../src/platform/clock';
import { startApp, type TestApp } from '../app';

describe('employee history', () => {
  let t: TestApp;
  let companyId: string;
  let warehouse: { id: string };
  let office: { id: string };
  let hana: Employee;
  let owen: Employee;
  let petra: Employee;
  let admin: Awaited<ReturnType<TestApp['as']>>;

  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(() => t.stop());

  // Petra was a picker for Hana, and has worked in the office for Owen since June 2025. A raise
  // came with it.
  beforeEach(async () => {
    await t.reset();
    jest.spyOn(t.app.get(Clock), 'now').mockReturnValue(new Date('2026-10-13T15:00:00Z'));
    companyId = (await t.make.company({ currency: 'EUR' })).id;
    warehouse = await t.make.department(companyId, { name: 'Warehouse' });
    office = await t.make.department(companyId, { name: 'Office' });
    hana = await t.make.employee(companyId, { firstName: 'Hana', lastName: 'Brook' });
    owen = await t.make.employee(companyId, { firstName: 'Owen', lastName: 'Castellan' });
    petra = await t.make.employee(companyId, {
      departmentId: warehouse.id,
      positionId: (await t.make.position(companyId, 'Picker')).id,
      managerId: hana.id,
      annualSalaryMinor: 3_350_000,
    });
    admin = await withRole('company_admin');
    await moveToOffice('2025-06-01');
    await admin
      .post(url('manager-changes'))
      .send({ managerId: owen.id, effectiveFrom: '2025-06-01', effectiveTo: null })
      .expect(200);
    await raise(3_600_000, '2025-06-01');
  });
  afterEach(() => jest.restoreAllMocks());

  const url = (what: string, id = petra.id) => `/api/app/employees/${id}/${what}`;
  const signIn = async (employee: Employee) => t.as(await t.make.user(companyId, { employee }));
  const withRole = async (role: AssignedRole, ...hrDepartmentIds: string[]) =>
    t.as(await t.make.user(companyId, { roles: [role], hrDepartmentIds }));
  const moveToOffice = async (effectiveFrom: string) =>
    admin
      .post(url('job-changes'))
      .send({
        effectiveFrom,
        effectiveTo: null,
        departmentId: office.id,
        positionId: (await t.make.position(companyId, 'Planner')).id,
        employmentType: 'part_time',
        weeklyMinutes: 1_920,
      })
      .expect(200);
  const raise = (amountMinor: number, effectiveFrom: string) =>
    t.prisma.$transaction((tx) =>
      t.app.get(CompensationService).recordChange(tx, {
        companyId,
        employeeId: petra.id,
        payType: 'salaried',
        amountMinor,
        overtimeEligible: false,
        reason: 'Promotion',
        effectiveFrom,
        effectiveTo: null,
        recordedBy: '0197a5b0-0000-7000-8000-000000000001',
      }),
    );

  describe('on one day', () => {
    it('shows the job, the manager and the pay from before and after a change', async () => {
      const client = await signIn(petra);
      const before = await client.get(url('as-of')).query({ day: '2025-03-14' }).expect(200);
      expect(before.body).toEqual({
        day: '2025-03-14',
        job: {
          department: { id: warehouse.id, name: 'Warehouse' },
          position: { id: expect.any(String), title: 'Picker' },
          employmentType: 'full_time',
          weeklyMinutes: 2_400,
        },
        manager: { id: hana.id, name: 'Hana Brook' },
        compensation: {
          payType: 'salaried',
          rate: { amountMinor: 3_350_000, currency: 'EUR' },
          overtimeEligible: false,
        },
      });
      const after = await client.get(url('as-of')).query({ day: '2025-09-15' }).expect(200);
      expect(after.body).toMatchObject({
        job: {
          department: { name: 'Office' },
          position: { title: 'Planner' },
          employmentType: 'part_time',
          weeklyMinutes: 1_920,
        },
        manager: { name: 'Owen Castellan' },
        compensation: { rate: { amountMinor: 3_600_000, currency: 'EUR' } },
      });
    });

    it('is empty before the first day of work', async () => {
      const res = await (
        await signIn(petra)
      )
        .get(url('as-of'))
        .query({ day: '2023-12-31' })
        .expect(200);
      expect(res.body).toEqual({
        day: '2023-12-31',
        job: null,
        manager: null,
        compensation: null,
      });
    });

    it('leaves pay out for everyone who may not see it, and keeps it for the manager', async () => {
      const query = { day: '2025-03-14' };
      for (const client of [admin, await signIn(hana)]) {
        const res = await client.get(url('as-of')).query(query).expect(200);
        expect(res.body.job.department.name).toBe('Warehouse');
        expect(res.body).not.toHaveProperty('compensation');
      }
      const res = await (await signIn(owen)).get(url('as-of')).query(query).expect(200);
      expect(res.body.compensation.rate.amountMinor).toBe(3_350_000);
    });

    it('is closed to colleagues when the day is still to come', async () => {
      const query = { day: '2026-10-14' };
      await (await signIn(hana)).get(url('as-of')).query(query).expect(403);
      await admin.get(url('as-of')).query(query).expect(200);
      await admin.get(url('as-of')).query({ day: '2026-02-30' }).expect(422);
      await admin.get(url('as-of')).expect(422);
    });

    it('is there for other modules, by ID', async () => {
      const people = t.app.get(PeopleService);
      const departmentOn = async (day: string) =>
        (await people.jobOn(companyId, petra.id, day))?.departmentId;
      expect(await departmentOn('2023-12-31')).toBeUndefined();
      expect(await departmentOn('2024-01-01')).toBe(warehouse.id);
      expect(await departmentOn('2025-03-14')).toBe(warehouse.id);
      expect(await departmentOn('2025-09-15')).toBe(office.id);
      expect(await departmentOn('2026-10-13')).toBe(office.id);
    });
  });

  describe('as a list', () => {
    const list = async (client: typeof admin, kind: string) =>
      (await client.get(url('history')).query({ kind }).expect(200)).body;

    it('shows the newest first', async () => {
      const client = await signIn(petra);
      expect(await list(client, 'job')).toMatchObject({
        kind: 'job',
        items: [
          { department: { name: 'Office' }, effectiveFrom: '2025-06-01', effectiveTo: null },
          {
            department: { name: 'Warehouse' },
            effectiveFrom: '2024-01-01',
            effectiveTo: '2025-06-01',
          },
        ],
      });
      expect((await list(client, 'manager')).items).toEqual([
        {
          manager: { id: owen.id, name: 'Owen Castellan' },
          effectiveFrom: '2025-06-01',
          effectiveTo: null,
        },
        {
          manager: { id: hana.id, name: 'Hana Brook' },
          effectiveFrom: '2024-01-01',
          effectiveTo: '2025-06-01',
        },
      ]);
      const pay = await list(client, 'compensation');
      expect(pay.items).toHaveLength(2);
      expect(pay.items[0]).toMatchObject({
        rate: { amountMinor: 3_600_000, currency: 'EUR' },
        effectiveFrom: '2025-06-01',
        effectiveTo: null,
      });
      expect(JSON.stringify(pay)).not.toContain('Promotion');
      await client.get(url('history')).query({ kind: 'address' }).expect(422);
    });

    it('does not show colleagues or managers what is planned', async () => {
      await admin
        .post(url('manager-changes'))
        .send({ managerId: hana.id, effectiveFrom: '2026-12-01', effectiveTo: null })
        .expect(200);
      await raise(3_900_000, '2026-12-01');

      const manager = await signIn(owen);
      expect((await list(manager, 'manager')).items[0]).toMatchObject({
        manager: { name: 'Owen Castellan' },
        effectiveTo: null,
      });
      const [pay] = (await list(manager, 'compensation')).items;
      expect(pay).toMatchObject({ rate: { amountMinor: 3_600_000 }, effectiveTo: null });

      const partner = await withRole('hr_partner', office.id);
      const planned = (await list(partner, 'manager')).items.slice(0, 2);
      expect(planned).toMatchObject([
        { manager: { name: 'Hana Brook' }, effectiveFrom: '2026-12-01' },
        { manager: { name: 'Owen Castellan' }, effectiveTo: '2026-12-01' },
      ]);
    });

    it('needs compensation.read for pay', async () => {
      const elsewhere = await withRole('hr_partner', warehouse.id);
      for (const client of [admin, elsewhere, await signIn(hana)]) {
        await client.get(url('history')).query({ kind: 'compensation' }).expect(403);
      }
      for (const client of [await withRole('payroll_admin'), await signIn(owen)]) {
        await client.get(url('history')).query({ kind: 'compensation' }).expect(200);
      }
    });
  });

  it('does not exist for another company or a guest', async () => {
    const other = (await t.make.company()).id;
    const stranger = await t.as(await t.make.user(other, { roles: ['payroll_admin'] }));
    for (const kind of ['job', 'manager', 'compensation']) {
      await stranger.get(url('history')).query({ kind }).expect(404);
    }
    await stranger.get(url('as-of')).query({ day: '2025-03-14' }).expect(404);
    await t.http().get(url('as-of')).query({ day: '2025-03-14' }).expect(401);
  });
});
