import type { Employee, User } from '@crewledger/db';
import { IdentityService } from '../../src/modules/identity';
import { Clock } from '../../src/platform/clock';
import { EventRegistry } from '../../src/platform/events';
import { startApp, type TestApp } from '../app';
import { overtakenBy } from '../overtaken';

const JOB = 'identity.close-accounts-of-leavers';

describe('accounts of people who leave', () => {
  let t: TestApp;
  let companyId: string;
  let petra: Employee;
  let account: User;

  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(() => t.stop());

  beforeEach(async () => {
    await t.reset();
    itIs('2026-10-21T15:00:00Z');
    companyId = (await t.make.company({ timeZone: 'America/Chicago' })).id;
    petra = await t.make.employee(companyId);
    account = await t.make.user(companyId, { employee: petra });
  });
  afterEach(() => jest.restoreAllMocks());

  const itIs = (moment: string) =>
    jest.spyOn(t.app.get(Clock), 'now').mockReturnValue(new Date(moment));
  const runJob = () => t.app.get(EventRegistry).scan().scheduled.get(JOB)!.run();
  const leave = async (endDate: string) => {
    const admin = await t.as(await t.make.user(companyId, { roles: ['company_admin'] }));
    await admin
      .post(`/api/app/employees/${petra.id}/termination`)
      .send({ endDate, reason: 'retired' })
      .expect(200);
  };
  const isOpen = async () => {
    const { disabledAt } = await t.prisma.user.findUniqueOrThrow({ where: { id: account.id } });
    return disabledAt === null;
  };

  it('stay open until the end date, on the calendar of the company', async () => {
    const client = await t.as(account);
    await leave('2026-12-01');
    await t.flushOutbox();
    // Already the first of December in UTC, and still the last of November in Chicago.
    itIs('2026-12-01T05:30:00Z');
    await runJob();
    expect(await isOpen()).toBe(true);

    itIs('2026-12-01T06:30:00Z');
    await runJob();
    expect(await isOpen()).toBe(false);
    await client.get('/api/app/me').expect(401);
    const session = await t.prisma.session.findFirstOrThrow({ where: { userId: account.id } });
    expect(session.revokedAt).not.toBeNull();
  });

  it('are closed at once when the last day is recorded too late', async () => {
    await leave('2026-10-01');
    expect(await isOpen()).toBe(true);
    await t.flushOutbox();
    expect(await isOpen()).toBe(false);
  });

  it('stay open for someone whose last day is taken back at that moment', async () => {
    await leave('2026-10-21');
    await overtakenBy(
      t.prisma,
      (tx) =>
        tx.employee.update({
          where: { id: petra.id },
          data: { endDate: null, endReason: null, endRecordedAt: null, endRecordedBy: null },
        }),
      runJob,
    );
    expect(await isOpen()).toBe(true);
  });

  it('are closed even when it does not work for someone else', async () => {
    const colleague = await t.make.employee(companyId, { endDate: '2026-10-01' });
    await t.make.user(companyId, { employee: colleague });
    await leave('2026-10-01');
    const stillOpen = () =>
      t.prisma.user.count({ where: { employeeId: { not: null }, disabledAt: null } });
    jest
      .spyOn(t.app.get(IdentityService), 'disableAccount')
      .mockRejectedValueOnce(new Error('try again'));
    await runJob();
    expect(await stillOpen()).toBe(1);
    await runJob();
    expect(await stillOpen()).toBe(0);
  });

  it('are not opened again when someone comes back', async () => {
    await t.prisma.userRole.create({ data: { userId: account.id, role: 'payroll_admin' } });
    const cookie = await t.make.cookieFor(account);
    await leave('2026-10-01');
    await runJob();
    const admin = await t.as(await t.make.user(companyId, { roles: ['company_admin'] }));
    const { departmentId, positionId } = await t.prisma.jobAssignment.findFirstOrThrow({
      where: { employeeId: petra.id },
    });
    const comeBack = (workEmail: string) =>
      admin.post('/api/app/employees').send({
        firstName: petra.firstName,
        lastName: petra.lastName,
        workEmail,
        birthDate: null,
        nationalId: null,
        startDate: '2026-11-02',
        job: { departmentId, positionId, employmentType: 'full_time', weeklyMinutes: 2_400 },
        managerId: null,
        compensation: { payType: 'salaried', amountMinor: 4_000_000, overtimeEligible: false },
        createAccount: true,
      });

    const sameRecord = await comeBack(petra.workEmail).expect(409);
    expect(sameRecord.body.code).toBe('work_email_taken');
    const sameAccount = await comeBack(account.email).expect(409);
    expect(sameAccount.body.code).toBe('account_exists');
    expect(await isOpen()).toBe(false);

    const { body } = await comeBack('back@test.example').expect(201);
    const fresh = await t.prisma.user.findFirstOrThrow({
      where: { employeeId: body.id },
      include: { roles: true, sessions: true },
    });
    expect(fresh).toMatchObject({ disabledAt: null, passwordHash: null, roles: [], sessions: [] });
    expect(await isOpen()).toBe(false);
    await t.http().get('/api/app/me').set('cookie', cookie).expect(401);
  });

  it('stay closed at the same moment when the job runs again, and leave others alone', async () => {
    const colleague = await t.make.user(companyId, { employee: await t.make.employee(companyId) });
    const outside = await t.make.user(companyId);
    await leave('2026-10-01');
    await runJob();
    const first = await t.prisma.user.findUniqueOrThrow({ where: { id: account.id } });
    itIs('2026-10-22T15:00:00Z');
    await runJob();
    expect(await t.prisma.user.findUniqueOrThrow({ where: { id: account.id } })).toEqual(first);
    const open = await t.prisma.user.count({
      where: { id: { in: [colleague.id, outside.id] }, disabledAt: null },
    });
    expect(open).toBe(2);
  });
});
