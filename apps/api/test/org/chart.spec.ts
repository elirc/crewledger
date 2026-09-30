import { toDate } from '@crewledger/dates';
import type { Employee } from '@crewledger/db';
import type { OrgChartEntry } from '@crewledger/contracts';
import { startApp, type TestApp } from '../app';

describe('org chart', () => {
  let t: TestApp;
  let companyId: string;
  let chief: Employee;
  let lead: Employee;
  let colleague: Awaited<ReturnType<TestApp['as']>>;

  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(() => t.stop());

  // Marta > Hana > Petra and Luis, who both work in the warehouse.
  beforeEach(async () => {
    await t.reset();
    companyId = (await t.make.company()).id;
    const office = { departmentId: (await t.make.department(companyId, { name: 'Office' })).id };
    const warehouse = {
      departmentId: (await t.make.department(companyId, { name: 'Warehouse' })).id,
      positionId: (await t.make.position(companyId, 'Picker')).id,
    };
    chief = await t.make.employee(companyId, {
      firstName: 'Marta',
      lastName: 'Lindgren',
      positionId: (await t.make.position(companyId, 'Managing director')).id,
      ...office,
    });
    lead = await t.make.employee(companyId, {
      firstName: 'Hana',
      lastName: 'Brook',
      managerId: chief.id,
      positionId: (await t.make.position(companyId, 'Warehouse lead')).id,
      departmentId: warehouse.departmentId,
    });
    const reports = { ...warehouse, managerId: lead.id };
    const petra = { firstName: 'Petra', lastName: 'Vance', annualSalaryMinor: 3_350_000 };
    const worker = await t.make.employee(companyId, { ...petra, ...reports });
    await t.make.employee(companyId, { firstName: 'Luis', lastName: 'Amado', ...reports });
    colleague = await t.as(await t.make.user(companyId, { employee: worker }));
  });

  const level = async (managerId?: string, client = colleague) => {
    const res = await client.get('/api/app/org/chart').query({ managerId }).expect(200);
    return res.body.items as OrgChartEntry[];
  };
  const names = async (managerId?: string) => (await level(managerId)).map((entry) => entry.name);

  it('starts with the people who have no manager', async () => {
    expect(await level()).toEqual([
      {
        id: chief.id,
        name: 'Marta Lindgren',
        positionTitle: 'Managing director',
        departmentName: 'Office',
        directReports: 1,
      },
    ]);
  });

  it('opens one level at a time and shows nothing else, least of all pay', async () => {
    expect(await level(chief.id)).toMatchObject([
      { name: 'Hana Brook', positionTitle: 'Warehouse lead', directReports: 2 },
    ]);
    const shared = { positionTitle: 'Picker', departmentName: 'Warehouse', directReports: 0 };
    expect(await level(lead.id)).toEqual([
      { id: expect.any(String), name: 'Luis Amado', ...shared },
      { id: expect.any(String), name: 'Petra Vance', ...shared },
    ]);
  });

  it('is about today, not about the past or the future', async () => {
    const reports = { managerId: lead.id, firstName: 'No' };
    await t.make.employee(companyId, { ...reports, lastName: 'Longer', endDate: '2025-03-01' });
    await t.make.employee(companyId, { ...reports, lastName: 'Start', startDate: '2099-01-05' });
    await t.make.employee(companyId, { lastName: 'Boss', startDate: '2099-01-05' });
    expect(await names()).toEqual(['Marta Lindgren']);
    expect(await names(lead.id)).toEqual(['Luis Amado', 'Petra Vance']);
    expect((await level(chief.id))[0]?.directReports).toBe(2);
  });

  it('shows the job someone has today', async () => {
    const jobs = { employeeId: lead.id };
    await t.prisma.jobAssignment.updateMany({
      where: jobs,
      data: { effectiveTo: toDate('2025-06-01') },
    });
    await t.prisma.jobAssignment.create({
      data: {
        companyId,
        ...jobs,
        departmentId: (await t.make.department(companyId, { name: 'Delivery' })).id,
        positionId: (await t.make.position(companyId, 'Delivery lead')).id,
        effectiveFrom: toDate('2025-06-01'),
      },
    });
    expect(await level(chief.id)).toMatchObject([
      { positionTitle: 'Delivery lead', departmentName: 'Delivery' },
    ]);
  });

  it('moves people to the top when their manager has left', async () => {
    await t.prisma.employee.update({
      where: { id: lead.id },
      data: { endDate: toDate('2025-03-01') },
    });
    expect(await names()).toEqual(['Luis Amado', 'Marta Lindgren', 'Petra Vance']);
    expect((await level())[1]?.directReports).toBe(0);
  });

  it('asks guests to sign in', async () => {
    await t.http().get('/api/app/org/chart').expect(401);
  });

  it('is separate for every company', async () => {
    const other = (await t.make.company()).id;
    const stranger = await t.as(await t.make.user(other, { roles: ['company_admin'] }));
    expect(await level(undefined, stranger)).toEqual([]);
    await stranger.get('/api/app/org/chart').query({ managerId: chief.id }).expect(404);
  });
});
