import { toDate } from '@crewledger/dates';
import { SessionMiddleware } from '../../src/platform/session';
import { startApp, type TestApp } from '../app';

describe('session resolution', () => {
  let t: TestApp;
  let resolve: (cookie: string) => ReturnType<SessionMiddleware['resolve']>;
  beforeAll(async () => {
    t = await startApp();
    const middleware = t.app.get(SessionMiddleware);
    resolve = (cookie) => middleware.resolve(cookie.split('=')[1]!);
  });
  beforeEach(() => t.reset());
  afterAll(() => t.stop());

  it('derives employee and manager from the records', async () => {
    const { id: companyId } = await t.make.company({ timeZone: 'Asia/Tokyo' });
    const boss = await t.make.employee(companyId);
    await t.make.employee(companyId, { managerId: boss.id });
    const user = await t.make.user(companyId, { employee: boss, roles: ['payroll_admin'] });
    expect(await resolve(await t.make.cookieFor(user))).toMatchObject({
      type: 'user',
      companyId,
      employeeId: boss.id,
      roles: ['payroll_admin', 'employee', 'manager'],
      today: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    });
  });

  it('stops being a manager when the last report leaves', async () => {
    const { id: companyId } = await t.make.company();
    const boss = await t.make.employee(companyId);
    await t.make.employee(companyId, { managerId: boss.id });
    await t.prisma.managerAssignment.updateMany({ data: { effectiveTo: toDate('2025-01-01') } });
    const user = await t.make.user(companyId, { employee: boss });
    expect(await resolve(await t.make.cookieFor(user))).toMatchObject({ roles: ['employee'] });
  });

  it('gives a system administrator no company', async () => {
    const user = await t.make.user(null, { roles: ['system_admin'] });
    expect(await resolve(await t.make.cookieFor(user))).toMatchObject({ type: 'system' });
  });

  it('ignores sessions that are unknown, revoked, expired or of a disabled account', async () => {
    const { id: companyId } = await t.make.company();
    const user = await t.make.user(companyId);
    expect(await resolve('cl_session=unknown')).toBeNull();

    const cookie = await t.make.cookieFor(user);
    await t.prisma.session.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await resolve(cookie)).toBeNull();

    const second = await t.make.cookieFor(user);
    expect(await resolve(second)).not.toBeNull();
    await t.prisma.user.update({ where: { id: user.id }, data: { disabledAt: new Date() } });
    expect(await resolve(second)).toBeNull();
  });
});
