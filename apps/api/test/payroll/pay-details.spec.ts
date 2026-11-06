import type { Day } from '@crewledger/dates';
import type { Employee } from '@crewledger/db';
import { startApp, type TestApp } from '../app';
import { addSchedule, itIs, signIn, type Client } from './helpers';

describe('pay details', () => {
  let t: TestApp;
  let companyId: string;
  let petra: Employee;
  let own: Client;
  let payroll: Client;

  beforeAll(async () => {
    t = await startApp();
    // Two requests at the same time need a server that stays open between them.
    await t.app.listen(0);
  });
  afterAll(() => t.stop());
  beforeEach(async () => {
    await t.reset();
    itIs(t, '2026-11-03');
    companyId = (await t.make.company()).id;
    petra = await t.make.employee(companyId);
    own = await t.as(await t.make.user(companyId, { employee: petra }));
    payroll = await signIn(t, companyId, 'payroll_admin');
  });
  afterEach(() => jest.restoreAllMocks());

  const url = (id = petra.id) => `/api/app/employees/${id}/pay-details`;
  const read = async (client = own) => (await client.get(url()).expect(200)).body as unknown;
  const choose = (pensionRateBps: number | null, effectiveFrom: Day, replacesLater?: boolean) =>
    own.post('/api/app/me/pension-changes').send({ pensionRateBps, effectiveFrom, replacesLater });
  const change = (
    fields: object,
    effectiveFrom: Day,
    effectiveTo: Day | null = null,
    by = payroll,
  ) => by.post(`${url()}-changes`).send({ ...fields, effectiveFrom, effectiveTo });
  const entry = (
    levyCategory: string,
    pensionRateBps: number | null,
    effectiveFrom: Day,
    effectiveTo: Day | null = null,
  ) => ({ levyCategory, pensionRateBps, effectiveFrom, effectiveTo });

  it('are the standard ones as long as nobody says something else', async () => {
    expect(await read()).toEqual({
      current: { levyCategory: 'A', pensionRateBps: null },
      items: [],
      standardPensionRateBps: 500,
      maxPensionRateBps: 1_500,
    });
  });

  it('let people choose their pension rate, up to the highest and not for days before', async () => {
    const late = await choose(800, '2026-11-02').expect(422);
    expect(late.body.code).toBe('starts_in_the_past');
    expect((await choose(1_501, '2026-11-03').expect(422)).body.code).toBe('pension_rate_too_high');
    const res = await choose(1_500, '2026-11-03').expect(200);
    expect(res.body).toMatchObject({
      current: { levyCategory: 'A', pensionRateBps: 1_500 },
      items: [entry('A', 1_500, '2026-11-03')],
    });
    await choose(0, '2026-12-01').expect(200);
    expect(await read(payroll)).toMatchObject({
      current: { pensionRateBps: 1_500 },
      items: [entry('A', 0, '2026-12-01'), entry('A', 1_500, '2026-11-03', '2026-12-01')],
    });
    // Back to the standard rate, also when a later scheme has another one.
    await choose(null, '2027-01-01').expect(200);
    expect(await read()).toMatchObject({
      items: [entry('A', null, '2027-01-01'), entry('A', 0, '2026-12-01', '2027-01-01'), {}],
    });
  });

  it('let people choose from the next period on when this one has been paid', async () => {
    const monthly = await addSchedule(payroll);
    const assign = { scheduleId: monthly, effectiveFrom: '2026-10-01' };
    await payroll
      .post(`/api/app/employees/${petra.id}/pay-schedule-changes`)
      .send(assign)
      .expect(200);
    // October ends on a Saturday, and was paid on the Friday.
    itIs(t, '2026-10-29');
    await choose(700, '2026-10-29').expect(200);
    itIs(t, '2026-10-30');
    for (const day of ['2026-10-30', '2026-10-31']) {
      expect((await choose(800, day).expect(409)).body).toMatchObject({
        code: 'pay_day_has_come',
        errors: [{ path: 'effectiveFrom', message: 'Choose 2026-11-01 or a later day' }],
      });
    }
    await choose(800, '2026-11-01').expect(200);
    expect(await read()).toMatchObject({
      items: [entry('A', 800, '2026-11-01'), entry('A', 700, '2026-10-29', '2026-11-01')],
    });
  });

  it('keep the field that does not change, also where it changes on a later day', async () => {
    await change({ levyCategory: 'B' }, '2027-01-01').expect(200);
    await choose(800, '2026-12-01').expect(200);
    expect(await read()).toMatchObject({
      items: [entry('B', 800, '2027-01-01'), entry('A', 800, '2026-12-01', '2027-01-01')],
    });
    const until = '2027-02-01';
    await change({ levyCategory: 'C', replacesLater: true }, '2026-12-15', until).expect(200);
    expect(await read()).toMatchObject({
      items: [
        entry('B', 800, '2027-02-01'),
        entry('C', 800, '2027-01-01', '2027-02-01'),
        entry('C', 800, '2026-12-15', '2027-01-01'),
        entry('A', 800, '2026-12-01', '2026-12-15'),
      ],
    });
  });

  it('keep a later change of the same field, unless you say that it can go', async () => {
    await choose(800, '2027-01-01').expect(200);
    const res = await choose(600, '2026-12-01').expect(409);
    expect(res.body).toMatchObject({
      code: 'later_pay_details',
      detail: expect.stringContaining('2027-01-01'),
    });
    // The category is another matter, and the same rate on an earlier day takes nothing away.
    await change({ levyCategory: 'B' }, '2026-12-01').expect(200);
    await choose(800, '2026-12-16').expect(200);
    await choose(600, '2026-12-01', true).expect(200);
    expect(await read()).toMatchObject({
      items: [
        entry('B', 600, '2027-01-01'),
        entry('B', 600, '2026-12-16', '2027-01-01'),
        entry('B', 600, '2026-12-01', '2026-12-16'),
      ],
    });
  });

  it('keep both changes when they are made at the same time', async () => {
    await Promise.all([
      change({ levyCategory: 'B' }, '2026-12-01').expect(200),
      choose(800, '2026-12-01').expect(200),
    ]);
    expect(await read()).toMatchObject({ items: [entry('B', 800, '2026-12-01')] });
  });

  it('can be corrected by payroll for days that have been, and keep what was there', async () => {
    await change({ levyCategory: 'C', pensionRateBps: 300 }, '2026-10-01').expect(200);
    await change({ levyCategory: 'B' }, '2026-10-01').expect(200);
    await change({ levyCategory: 'B' }, '2026-10-01').expect(200);
    expect(await read()).toMatchObject({ items: [entry('B', 300, '2026-10-01')] });
    expect(await t.prisma.payDetails.count({ where: { supersededAt: { not: null } } })).toBe(1);
    await change({}, '2026-10-01').expect(422);
    await change({ levyCategory: 'B' }, '2023-12-31').expect(422);
    // Someone can have started before the first payroll scheme.
    const { id } = await t.make.employee(companyId, { startDate: '2018-05-01' });
    const since = { effectiveFrom: '2018-05-01', effectiveTo: null };
    await payroll
      .post(`${url(id)}-changes`)
      .send({ pensionRateBps: 1_500, ...since })
      .expect(200);

    // Company admins read the audit log, so it does not say what changed into what.
    const audited = await t.prisma.auditEntry.findMany({
      where: { targetId: petra.id },
      orderBy: { id: 'asc' },
    });
    const days = { effectiveFrom: '2026-10-01', effectiveTo: null };
    expect(audited).toMatchObject([
      { companyId, action: 'pay_details.changed', targetType: 'employee', targetId: petra.id },
      {},
    ]);
    expect(audited.map((one) => one.details)).toEqual([
      { fields: ['levyCategory', 'pensionRateBps'], ...days },
      { fields: ['levyCategory'], ...days },
    ]);
  });

  it('lose nothing when someone is leaving and stays after all', async () => {
    const admin = await signIn(t, companyId, 'company_admin');
    const termination = `/api/app/employees/${petra.id}/termination`;
    await change({ levyCategory: 'B' }, '2027-01-01').expect(200);
    await admin.post(termination).send({ endDate: '2026-12-01', reason: 'resigned' }).expect(200);
    await choose(800, '2026-11-16').expect(200);
    expect((await choose(900, '2026-12-01').expect(422)).body.code).toBe('outside_employment');
    await admin.delete(termination).expect(200);
    expect(await read()).toMatchObject({
      items: [entry('B', 800, '2027-01-01'), entry('A', 800, '2026-11-16', '2027-01-01')],
    });
  });

  it('are for the person and for payroll admins of the company', async () => {
    const hana = await t.make.employee(companyId);
    await t.prisma.managerAssignment.create({
      data: {
        companyId,
        employeeId: petra.id,
        managerId: hana.id,
        effectiveFrom: new Date('2024-01-01'),
      },
    });
    const roles = ['company_admin', 'hr_partner'] as const;
    const others = await t.as(await t.make.user(companyId, { employee: hana, roles: [...roles] }));
    await others.get(url()).expect(403);
    await change({ levyCategory: 'B' }, '2026-12-01', null, others).expect(403);
    // Nobody chooses their own levy category, and that goes for payroll admins too.
    await change({ levyCategory: 'B' }, '2026-12-01', null, own).expect(403);
    const luis = await t.make.employee(companyId);
    const ownAdmin = await t.as(
      await t.make.user(companyId, { employee: luis, roles: ['payroll_admin'] }),
    );
    const category = { levyCategory: 'B', effectiveFrom: '2026-01-01', effectiveTo: null };
    const res = await ownAdmin
      .post(`${url(luis.id)}-changes`)
      .send(category)
      .expect(403);
    expect(res.body.code).toBe('own_pay_details');

    const stranger = await signIn(t, (await t.make.company()).id, 'payroll_admin');
    await stranger.get(url()).expect(404);
    await change({ levyCategory: 'B' }, '2026-12-01', null, stranger).expect(404);
    expect(await t.prisma.payDetails.count()).toBe(0);
  });
});
