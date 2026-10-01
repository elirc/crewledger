import type { Employee } from '@crewledger/db';
import { IdentityService } from '../../src/modules/identity';
import { PrismaService } from '../../src/platform/prisma.service';
import { SessionMiddleware } from '../../src/platform/session';
import { startApp, type TestApp } from '../app';

describe('accounts of employees', () => {
  let t: TestApp;
  let identity: IdentityService;
  let companyId: string;
  let employee: Employee;

  beforeAll(async () => {
    t = await startApp();
    identity = t.app.get(IdentityService);
  });
  beforeEach(async () => {
    await t.reset();
    companyId = (await t.make.company()).id;
    employee = await t.make.employee(companyId);
  });
  afterAll(() => t.stop());

  const create = (company: string, employeeId: string, email: string) =>
    t.app
      .get(PrismaService)
      .transaction((tx) =>
        identity.createAccount(tx, company, { employeeId, email, displayName: 'Petra Vance' }),
      );
  const disable = (company: string, employeeId: string) =>
    t.app.get(PrismaService).transaction((tx) => identity.disableAccount(tx, company, employeeId));
  const works = async (cookie: string) =>
    (await t.app.get(SessionMiddleware).resolve(cookie.split('=')[1]!)) !== null;

  it('start without a password and with nothing but what the employee record gives', async () => {
    const id = await create(companyId, employee.id, 'petra.vance@test.example');
    const user = await t.prisma.user.findUniqueOrThrow({ where: { id }, include: { roles: true } });
    expect(user).toMatchObject({
      companyId,
      employeeId: employee.id,
      email: 'petra.vance@test.example',
      passwordHash: null,
      disabledAt: null,
      roles: [],
    });
  });

  it('are one per person and one per address, across all companies', async () => {
    await create(companyId, employee.id, 'petra.vance@test.example');
    const taken = { status: 409, code: 'account_exists' };
    await expect(create(companyId, employee.id, 'petra@test.example')).rejects.toMatchObject(taken);

    const { id: other } = await t.make.company();
    const namesake = await t.make.employee(other);
    await expect(create(other, namesake.id, 'Petra.Vance@test.example')).rejects.toMatchObject(
      taken,
    );
  });

  it('cannot be linked to an employee of another company', async () => {
    const { id: other } = await t.make.company();
    await expect(create(other, employee.id, 'petra.vance@test.example')).rejects.toThrow();
    expect(await t.prisma.user.count()).toBe(0);
  });

  it('are closed together with their sessions, once', async () => {
    const user = await t.make.user(companyId, { employee });
    const colleague = await t.make.user(companyId, { employee: await t.make.employee(companyId) });
    const cookies = [await t.make.cookieFor(user), await t.make.cookieFor(user)];
    const untouched = await t.make.cookieFor(colleague);

    await disable(companyId, employee.id);
    const { disabledAt } = await t.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(disabledAt).not.toBeNull();
    expect(await works(cookies[0]!)).toBe(false);
    expect(await t.prisma.session.count({ where: { userId: user.id, revokedAt: null } })).toBe(0);
    expect(await works(untouched)).toBe(true);

    await disable(companyId, employee.id);
    expect(await t.prisma.user.findUnique({ where: { id: user.id } })).toMatchObject({
      disabledAt,
    });
  });

  it('stay open when another company asks, and nobody minds a missing one', async () => {
    const user = await t.make.user(companyId, { employee });
    const cookie = await t.make.cookieFor(user);
    await disable((await t.make.company()).id, employee.id);
    expect(await works(cookie)).toBe(true);
    await disable(companyId, (await t.make.employee(companyId)).id);
  });
});
