import { meSchema, type Me } from '@crewledger/contracts';
import { Clock } from '../../src/platform/clock';
import { startApp, type TestApp } from '../app';

describe('GET /api/app/me', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await startApp();
  });
  beforeEach(async () => {
    await t.reset();
    jest.spyOn(t.app.get(Clock), 'now').mockReturnValue(new Date('2026-10-01T02:30:00Z'));
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => t.stop());

  const me = async (user: Parameters<TestApp['as']>[0]): Promise<Me> => {
    const res = await (await t.as(user)).get('/api/app/me').expect(200);
    return meSchema.strict().parse(res.body);
  };

  it('describes the person, their company and its day', async () => {
    const company = await t.make.company({
      name: 'Fernhill Foods',
      currency: 'EUR',
      timeZone: 'America/Chicago',
    });
    await t.make.company();
    const boss = await t.make.employee(company.id, { firstName: 'Hana', lastName: 'Brook' });
    await t.make.employee(company.id, { managerId: boss.id });
    const user = await t.make.user(company.id, { employee: boss, roles: ['payroll_admin'] });

    expect(await me(user)).toMatchObject({
      user: { id: user.id, email: user.email, displayName: 'Hana Brook' },
      company: {
        id: company.id,
        name: 'Fernhill Foods',
        currency: 'EUR',
        timeZone: 'America/Chicago',
      },
      employeeId: boss.id,
      roles: ['payroll_admin', 'employee', 'manager'],
      today: '2026-09-30',
      permissions: {
        'compensation.read': expect.arrayContaining(['self', 'line', 'company']),
        'payroll.run': ['company'],
        'timesheet.submit': ['self'],
      },
    });
  });

  it('leaves out what the person may not do', async () => {
    const { id: companyId } = await t.make.company();
    const { employeeId, permissions } = await me(
      await t.make.user(companyId, { roles: ['company_admin'] }),
    );
    expect(employeeId).toBeNull();
    expect(permissions['user.assign_role']).toEqual(['company']);
    expect(permissions).not.toHaveProperty(['compensation.read']);
    expect(permissions).not.toHaveProperty(['payslip.read']);
  });

  it('gives a system administrator no company and nothing about its people', async () => {
    const answer = await me(await t.make.user(null, { roles: ['system_admin'] }));
    expect(answer).toMatchObject({ company: null, employeeId: null, today: null });
    expect(answer.permissions).toEqual({
      'company.read': ['all'],
      'company.update': ['all'],
      'company.create': ['all'],
      'user.read': ['all'],
      'user.assign_role': ['all'],
      'audit.read': ['all'],
    });
  });

  it('asks a guest to sign in', async () => {
    await t.http().get('/api/app/me').expect(401);
  });
});
