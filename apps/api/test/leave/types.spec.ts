import type { LeaveTypeDetails } from '@crewledger/contracts';
import type { AssignedRole } from '@crewledger/db';
import { startApp, type TestApp } from '../app';
import { addTypes, typeId } from './helpers';

const url = '/api/app/leave-types';
const policy = {
  minutesPerYear: 2_400,
  accruesMonthly: false,
  carryOverLimitMinutes: null,
  allowsNegative: false,
};
const study = { name: 'Study leave', paid: true, policy };

describe('leave types', () => {
  let t: TestApp;
  let companyId: string;

  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(() => t.stop());
  beforeEach(async () => {
    await t.reset();
    companyId = (await t.make.company()).id;
    await addTypes(t, companyId);
  });

  const signIn = async (id: string, ...roles: AssignedRole[]) =>
    t.as(await t.make.user(id, { employee: await t.make.employee(id), roles }));
  const listed = async (client: Awaited<ReturnType<typeof signIn>>) =>
    ((await client.get(url).expect(200)).body as { items: LeaveTypeDetails[] }).items;

  it('are there soon after a company was opened, once', async () => {
    const support = await t.as(await t.make.user(null, { roles: ['system_admin'] }));
    const res = await support
      .post('/api/app/platform/companies')
      .send({
        slug: 'north-pier',
        name: 'North Pier',
        timeZone: 'Europe/Oslo',
        currency: 'NOK',
        admin: { email: 'ada@north-pier.example', displayName: 'Ada Berg' },
      })
      .expect(201);
    await t.flushOutbox();
    // The event may come again, also after the admin has renamed something.
    await t.prisma.leaveType.updateMany({
      where: { companyId: res.body.id as string, code: 'annual' },
      data: { name: 'Holidays' },
    });
    await t.prisma.outboxEvent.updateMany({ data: { publishedAt: null } });
    await t.flushOutbox();

    expect(await listed(await signIn(res.body.id as string))).toEqual([
      {
        id: expect.any(String),
        code: 'annual',
        name: 'Holidays',
        paid: true,
        policy: {
          minutesPerYear: 12_000,
          accruesMonthly: true,
          carryOverLimitMinutes: 2_400,
          allowsNegative: false,
        },
      },
      expect.objectContaining({ code: 'sick', paid: true }),
      expect.objectContaining({ code: 'unpaid', paid: false }),
    ]);
  });

  it('can be added and changed by a company admin, but not from paid to unpaid', async () => {
    const admin = await signIn(companyId, 'company_admin');
    const { body: created } = await admin.post(url).send(study).expect(201);
    expect(created).toEqual({ id: expect.any(String), code: null, ...study });
    const names = (await listed(await signIn(companyId))).map(({ name }) => name);
    expect(names).toEqual(['Annual leave', 'Sick leave', 'Study leave', 'Unpaid leave']);

    const change = { name: 'Training', policy: { ...policy, minutesPerYear: 4_800 } };
    const one = `${url}/${created.id}`;
    const changed = await admin.put(one).send(change).expect(200);
    expect(changed.body).toEqual({ id: created.id, code: null, paid: true, ...change });
    await admin
      .put(one)
      .send({ ...change, paid: false })
      .expect(422);

    const audited = await t.prisma.auditEntry.findMany({ orderBy: { id: 'asc' } });
    expect(audited.map(({ action, details }) => ({ action, details }))).toEqual([
      { action: 'leave_type.created', details: study },
      { action: 'leave_type.updated', details: { from: { name: study.name, policy }, to: change } },
    ]);
  });

  it('have different names inside a company', async () => {
    const admin = await signIn(companyId, 'company_admin');
    const sick = await typeId(t, companyId, 'sick');
    const taken = { ...study, name: 'Annual leave' };
    expect((await admin.post(url).send(taken).expect(409)).body).toMatchObject({
      code: 'leave_type_name_taken',
      errors: [{ path: 'name' }],
    });
    await admin.put(`${url}/${sick}`).send({ name: 'Annual leave', policy }).expect(409);

    const other = (await t.make.company()).id;
    await (await signIn(other, 'company_admin')).post(url).send(taken).expect(201);
  });

  it('do not change between months and years once someone has earned any', async () => {
    const admin = await signIn(companyId, 'company_admin');
    const { body: created } = await admin.post(url).send(study).expect(201);
    const one = `${url}/${created.id}`;
    const monthly = { name: study.name, policy: { ...policy, accruesMonthly: true } };
    await admin.put(one).send(monthly).expect(200);

    const { id: employeeId } = await t.make.employee(companyId);
    const { id: accountId } = await t.prisma.leaveAccount.create({
      data: { companyId, employeeId, typeId: created.id },
    });
    await t.prisma.leaveEntry.create({
      data: { companyId, accountId, kind: 'accrual', minutes: 200, month: new Date('2026-10-01') },
    });
    const res = await admin.put(one).send({ name: study.name, policy }).expect(409);
    expect(res.body.code).toBe('leave_already_earned');
    await admin
      .put(one)
      .send({ ...monthly, name: 'Training' })
      .expect(200);
  });

  it('are changed by nobody else, and do not exist for another company', async () => {
    const annual = await typeId(t, companyId, 'annual');
    const change = { name: 'Mine', policy };
    const others = await signIn(companyId, 'hr_partner', 'payroll_admin');
    await others.post(url).send(study).expect(403);
    await others.put(`${url}/${annual}`).send(change).expect(403);
    await t.http().get(url).expect(401);

    const stranger = await signIn((await t.make.company()).id, 'company_admin');
    await stranger.put(`${url}/${annual}`).send(change).expect(404);
    expect(await listed(stranger)).toEqual([]);
  });
});
