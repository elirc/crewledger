import type { EmployeePage } from '@crewledger/contracts';
import { toDate } from '@crewledger/dates';
import { startApp, type TestApp } from '../app';

describe('employee directory', () => {
  let t: TestApp;
  let companyId: string;
  let ops: { id: string };
  let warehouse: { id: string };
  let colleague: Awaited<ReturnType<TestApp['as']>>;

  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(() => t.stop());

  // Operations has Owen, and the warehouse below it has Hana and Petra. Ines is in the office.
  beforeEach(async () => {
    await t.reset();
    companyId = (await t.make.company()).id;
    ops = await t.make.department(companyId, { name: 'Operations' });
    warehouse = await t.make.department(companyId, { name: 'Warehouse', parentId: ops.id });
    const office = await t.make.department(companyId, { name: 'Office' });
    const picker = { positionId: (await t.make.position(companyId, 'Picker')).id };
    const hire = (firstName: string, lastName: string, departmentId: string) =>
      t.make.employee(companyId, { firstName, lastName, departmentId, ...picker });
    await hire('Petra', 'Vance', warehouse.id);
    await hire('Owen', 'Castellan', ops.id);
    await hire('Hana', 'Brook', warehouse.id);
    const ines = await hire('Ines', 'Duval', office.id);
    colleague = await t.as(await t.make.user(companyId, { employee: ines }));
  });

  const list = async (query: Record<string, string | number> = {}, client = colleague) => {
    const res = await client.get('/api/app/employees').query(query).expect(200);
    return res.body as EmployeePage;
  };
  const names = async (query: Record<string, string | number> = {}, client = colleague) =>
    (await list(query, client)).items.map((person) => person.lastName);

  it('shows everyone in the company the public part, by name', async () => {
    const { items, nextCursor } = await list();
    expect(items.map((person) => person.lastName)).toEqual([
      'Brook',
      'Castellan',
      'Duval',
      'Vance',
    ]);
    expect(nextCursor).toBeNull();
    expect(items[0]).toEqual({
      id: expect.any(String),
      number: expect.any(String),
      firstName: 'Hana',
      lastName: 'Brook',
      workEmail: expect.stringContaining('@test.example'),
      status: 'active',
      positionTitle: 'Picker',
      departmentName: 'Warehouse',
    });
  });

  it('pages through people with the same name without losing or repeating anyone', async () => {
    for (const firstName of ['Kim', 'Kim', 'Kim', 'Alex']) {
      await t.make.employee(companyId, { firstName, lastName: 'Brook' });
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: EmployeePage = await list(cursor ? { limit: 3, cursor } : { limit: 3 });
      seen.push(...page.items.map((person) => person.id));
      cursor = page.nextCursor;
    } while (cursor);
    const all = await list({ limit: 100 });
    expect(seen).toEqual(all.items.map((person) => person.id));
    expect(new Set(seen).size).toBe(8);
  });

  it('finds people by name, number and work email', async () => {
    const [hana] = (await list()).items;
    expect(await names({ q: 'bro' })).toEqual(['Brook']);
    expect(await names({ q: ' hana  BROOK ' })).toEqual(['Brook']);
    expect(await names({ q: 'hana vance' })).toEqual([]);
    expect(await names({ q: hana!.number })).toEqual(['Brook']);
    expect(await names({ q: hana!.workEmail.toUpperCase() })).toEqual(['Brook']);
  });

  it('takes wildcards in a search literally', async () => {
    expect(await names({ q: '%' })).toEqual([]);
    expect(await names({ q: '_' })).toEqual([]);
    expect(await names({ q: '\\' })).toEqual([]);
    for (const [lastName, workEmail] of [
      ['Vance', 'petra_v@test.example'],
      ['Brook', 'petraxv@test.example'],
    ]) {
      await t.prisma.employee.updateMany({ where: { lastName }, data: { workEmail } });
    }
    expect(await names({ q: 'petra_v' })).toEqual(['Vance']);
  });

  it('does not let a search find private details', async () => {
    await t.prisma.employee.updateMany({
      where: { lastName: 'Vance' },
      data: { personalEmail: 'hidden@home.example', phone: '555123', nationalId: 'FAKE-ID-777' },
    });
    expect(await names({ q: 'hidden' })).toEqual([]);
    expect(await names({ q: '555123' })).toEqual([]);
    expect(await names({ q: 'FAKE-ID' })).toEqual([]);
  });

  it('filters by department, including the ones below it', async () => {
    expect(await names({ departmentId: ops.id })).toEqual(['Brook', 'Castellan', 'Vance']);
    expect(await names({ departmentId: warehouse.id })).toEqual(['Brook', 'Vance']);
    expect(await names({ departmentId: warehouse.id, q: 'petra' })).toEqual(['Vance']);
  });

  it('counts people in the department they are in today', async () => {
    const [hana] = (await list({ q: 'hana' })).items;
    const job = { companyId, employeeId: hana!.id };
    const { positionId } = await t.prisma.jobAssignment.findFirstOrThrow({ where: job });
    await t.prisma.jobAssignment.updateMany({
      where: job,
      data: { effectiveTo: toDate('2025-06-01') },
    });
    const effectiveFrom = toDate('2025-06-01');
    await t.prisma.jobAssignment.create({
      data: { ...job, positionId, departmentId: ops.id, effectiveFrom },
    });
    expect(await names({ departmentId: warehouse.id })).toEqual(['Vance']);
    expect((await list({ q: 'hana' })).items[0]?.departmentName).toBe('Operations');
  });

  it('knows who works here, who is about to and who has left', async () => {
    const inside = { departmentId: warehouse.id };
    await t.make.employee(companyId, { ...inside, lastName: 'Gone', endDate: '2025-03-01' });
    await t.make.employee(companyId, { ...inside, lastName: 'Soon', startDate: '2099-01-05' });
    await t.make.employee(companyId, { ...inside, lastName: 'Notice', endDate: '2099-01-05' });
    expect(await names({ status: 'active' })).toEqual([
      'Brook',
      'Castellan',
      'Duval',
      'Notice',
      'Vance',
    ]);
    const admin = await t.as(await t.make.user(companyId, { roles: ['company_admin'] }));
    expect(await names({ status: 'starting' }, admin)).toEqual(['Soon']);
    expect(await names({ status: 'starting' })).toEqual([]);
    expect(await names({ status: 'left' })).toEqual(['Gone']);
    // They still belong to their first or last department.
    const { items } = await list({ departmentId: warehouse.id }, admin);
    expect(items.map((person) => [person.lastName, person.status, person.departmentName])).toEqual([
      ['Brook', 'active', 'Warehouse'],
      ['Gone', 'left', 'Warehouse'],
      ['Notice', 'active', 'Warehouse'],
      ['Soon', 'starting', 'Warehouse'],
      ['Vance', 'active', 'Warehouse'],
    ]);
  });

  it('is separate for every company', async () => {
    const other = (await t.make.company()).id;
    const outsider = await t.make.employee(other, { lastName: 'Outsider' });
    const stranger = await t.as(await t.make.user(other, { roles: ['company_admin'] }));
    const { items } = await list({}, stranger);
    expect(items.map((person) => person.lastName)).toEqual(['Outsider']);
    await stranger.get('/api/app/employees').query({ departmentId: ops.id }).expect(404);
    const res = await colleague.get('/api/app/employees').query({ cursor: outsider.id });
    expect([res.status, res.body.code]).toEqual([422, 'invalid_cursor']);
  });

  it('asks guests to sign in', async () => {
    await t.http().get('/api/app/employees').expect(401);
  });
});
