import type { Page, PayrollRunSummary } from '@crewledger/contracts';
import type { PayrollRunStatus } from '@crewledger/db';
import { startApp, type TestApp } from '../app';
import { addSchedule, itIs, periodOf, signIn, type Client } from './helpers';

const RUNS = '/api/app/payroll-runs';

describe('payroll runs', () => {
  let t: TestApp;
  let companyId: string;
  let payroll: Client;
  let monthly: string;
  let october: string;
  let november: string;

  beforeAll(async () => {
    t = await startApp();
    // Two requests at the same time need a server that stays open between them.
    await t.app.listen(0);
  });
  afterAll(() => t.stop());
  beforeEach(async () => {
    await t.reset();
    itIs(t, '2026-11-10');
    companyId = (await t.make.company()).id;
    const greta = await t.make.employee(companyId, { firstName: 'Greta', lastName: 'Holm' });
    payroll = await t.as(
      await t.make.user(companyId, { employee: greta, roles: ['payroll_admin'] }),
    );
    monthly = await addSchedule(payroll);
    october = await periodOf(payroll, monthly, '2026-10-01');
    november = await periodOf(payroll, monthly, '2026-11-01');
  });
  afterEach(() => jest.restoreAllMocks());

  const start = (periodId: string, by = payroll) => by.post(RUNS).send({ periodId });
  const create = async (periodId: string) =>
    (await start(periodId).expect(201)).body as PayrollRunSummary;
  const cancel = (id: string, by = payroll) => by.post(`${RUNS}/${id}/cancel`);
  const list = async (query = '', by = payroll) =>
    (await by.get(`${RUNS}${query}`).expect(200)).body as Page<PayrollRunSummary>;

  it('start as a draft for the people on one schedule', async () => {
    const run = await create(october);
    expect(run).toEqual({
      id: expect.any(String),
      reference: 'PR-00001',
      kind: 'regular',
      status: 'draft',
      schedule: { id: monthly, name: 'Monthly' },
      // The last day is a Saturday, so people get their money on the Friday.
      period: {
        id: october,
        startDate: '2026-10-01',
        endDate: '2026-11-01',
        payDate: '2026-10-30',
      },
      createdBy: { id: expect.any(String), name: 'Greta Holm' },
      createdAt: '2026-11-10T15:00:00.000Z',
      currency: 'USD',
      totals: null,
    });
    expect((await payroll.get(`${RUNS}/${run.id}`).expect(200)).body).toEqual(run);

    const audited = await t.prisma.auditEntry.findFirst({ where: { targetId: run.id } });
    expect(audited).toMatchObject({
      companyId,
      action: 'payroll_run.created',
      targetType: 'payroll_run',
      details: { reference: 'PR-00001', periodId: october },
    });
  });

  it('are listed with the newest first, page by page', async () => {
    const first = await create(october);
    const second = await create(november);
    expect((await list()).items).toEqual([second, first]);
    const page = await list('?limit=1');
    expect(page).toEqual({ items: [second], nextCursor: second.id });
    expect(await list(`?limit=1&cursor=${second.id}`)).toEqual({
      items: [first],
      nextCursor: null,
    });
  });

  it('exist once for a period, until that one is cancelled', async () => {
    const run = await create(october);
    expect((await start(october).expect(409)).body).toMatchObject({
      code: 'run_exists',
      errors: [{ path: 'periodId', message: 'PR-00001 is the run for this period' }],
    });
    expect((await cancel(run.id).expect(200)).body).toMatchObject({ status: 'cancelled' });
    // What was cancelled stays in the list, and nobody else gets its number.
    expect(await create(october)).toMatchObject({ reference: 'PR-00002' });
    expect((await list()).items).toHaveLength(2);
    // The next one can be cancelled as well.
    await cancel((await list()).items[0]!.id).expect(200);
    expect(await create(october)).toMatchObject({ reference: 'PR-00003' });
  });

  it('are made once when two people start them at the same time', async () => {
    const answers = await Promise.all([1, 2, 3].map(() => start(october)));
    expect(answers.map(({ status }) => status).sort()).toEqual([201, 409, 409]);
    expect(await t.prisma.payrollRun.count()).toBe(1);

    // The database would refuse a second one too.
    const { id: _id, ...run } = await t.prisma.payrollRun.findFirstOrThrow();
    const again = { ...run, number: 2 };
    await expect(t.prisma.payrollRun.create({ data: again })).rejects.toMatchObject({
      code: 'P2002',
    });
    // A correction is another matter, and so is a run that was cancelled.
    await t.prisma.payrollRun.create({ data: { ...again, kind: 'correction' } });
    await t.prisma.payrollRun.create({ data: { ...again, number: 3, status: 'cancelled' } });
  });

  it('get their own number when they are made at the same time', async () => {
    const answers = await Promise.all([start(october), start(november)]);
    const references = answers.map(({ body }) => (body as PayrollRunSummary).reference);
    expect(references.sort()).toEqual(['PR-00001', 'PR-00002']);
  });

  it('do not start before their period', async () => {
    const december = await periodOf(payroll, monthly, '2026-12-01');
    const res = await start(december).expect(422);
    expect(res.body).toMatchObject({ code: 'period_not_started', errors: [{ path: 'periodId' }] });
    itIs(t, '2026-12-01');
    await create(december);
    await start('0197a5b0-0000-7000-8000-000000000001').expect(404);
  });

  it.each<[PayrollRunStatus, number]>([
    ['draft', 200],
    ['calculating', 409],
    ['calculation_failed', 200],
    ['preview', 200],
    ['approved', 409],
    ['finalising', 409],
    ['finalise_failed', 409],
    ['finalised', 409],
    ['cancelled', 409],
  ])('that are in the state %s answer %i when someone cancels them', async (status, answer) => {
    const { id } = await create(october);
    const totals = { payslipCount: 1, grossMinor: 450_000, netMinor: 344_275, costMinor: 491_625 };
    const data = { status, calculatedAt: new Date('2026-11-10T15:00:00Z'), ...totals };
    await t.prisma.payrollRun.update({ where: { id }, data });
    const res = await cancel(id).expect(answer);
    if (answer === 409) expect(res.body.code).toBe('run_status');
    const after = (await payroll.get(`${RUNS}/${id}`).expect(200)).body as PayrollRunSummary;
    expect(after.status).toBe(answer === 200 ? 'cancelled' : status);
  });

  it('are for payroll admins of the company', async () => {
    const run = await create(october);
    const others = await signIn(t, companyId, 'company_admin', 'hr_partner');
    await others.get(RUNS).expect(403);
    await others.get(`${RUNS}/${run.id}`).expect(403);
    await start(november, others).expect(403);
    await cancel(run.id, others).expect(403);

    const stranger = await signIn(t, (await t.make.company()).id, 'payroll_admin');
    expect(await list('', stranger)).toEqual({ items: [], nextCursor: null });
    await stranger.get(`${RUNS}/${run.id}`).expect(404);
    await cancel(run.id, stranger).expect(404);
    await start(november, stranger).expect(404);
    expect((await payroll.get(`${RUNS}/${run.id}`).expect(200)).body).toEqual(run);

    // Every company counts for itself.
    const theirs = await addSchedule(stranger);
    const res = await start(await periodOf(stranger, theirs, '2026-10-01'), stranger).expect(201);
    expect(res.body).toMatchObject({ reference: 'PR-00001' });
  });
});
