import type { PayPeriodDetails } from '@crewledger/contracts';
import { toDate, toDay } from '@crewledger/dates';
import type { Db } from '@crewledger/db';
import { PaySchedulesService } from '../../src/modules/payroll/pay-schedules.service';
import { EventRegistry } from '../../src/platform/events';
import { startApp, type TestApp } from '../app';
import { overtakenBy } from '../overtaken';
import { addSchedule, itIs, signIn, type Client } from './helpers';

const url = '/api/app/pay-schedules';

describe('pay schedules', () => {
  let t: TestApp;
  let companyId: string;
  let payroll: Client;

  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(() => t.stop());
  beforeEach(async () => {
    await t.reset();
    itIs(t, '2026-11-03');
    companyId = (await t.make.company()).id;
    payroll = await signIn(t, companyId, 'payroll_admin');
  });
  afterEach(() => jest.restoreAllMocks());

  const input = {
    name: 'Wages',
    frequency: 'fortnightly',
    firstDay: '2026-10-05',
    payDayOffset: 5,
  };
  const runJob = () => t.app.get(EventRegistry).scan().scheduled.get('payroll.add-periods')!.run();
  /** Every period in the database as [first day, first day after, pay day]. */
  const periodsOf = async (scheduleId: string) => {
    const rows = await t.prisma.payPeriod.findMany({
      where: { scheduleId },
      orderBy: { startDate: 'asc' },
    });
    return rows.map((row) => [toDay(row.startDate), toDay(row.endDate), toDay(row.payDate)]);
  };

  it('have periods for a year ahead as soon as they are made', async () => {
    const { body: created } = await payroll.post(url).send(input).expect(201);
    expect(created).toEqual({ id: expect.any(String), ...input });
    expect((await payroll.get(url).expect(200)).body).toEqual({ items: [created] });

    const { body } = await payroll
      .get(`${url}/${created.id}/periods?from=2026-10-18&to=2026-11-03`)
      .expect(200);
    const { items } = body as { items: PayPeriodDetails[] };
    expect(items).toEqual([
      expect.objectContaining({ startDate: '2026-10-05', endDate: '2026-10-19' }),
      expect.objectContaining({ startDate: '2026-10-19', endDate: '2026-11-02' }),
      {
        id: expect.any(String),
        startDate: '2026-11-02',
        endDate: '2026-11-16',
        payDate: '2026-11-20',
      },
    ]);
    // The last one has 4 November 2027 in it, which is 366 days from now.
    const all = await periodsOf(created.id);
    expect(all).toHaveLength(29);
    expect(all.at(-1)).toEqual(['2027-11-01', '2027-11-15', '2027-11-19']);

    const audited = await t.prisma.auditEntry.findMany();
    expect(audited).toMatchObject([
      { companyId, action: 'pay_schedule.created', targetId: created.id, details: input },
    ]);
  });

  it('get more periods as time goes by, each of them once', async () => {
    const id = await addSchedule(payroll);
    await runJob();
    expect(await periodsOf(id)).toHaveLength(14);

    itIs(t, '2027-02-10');
    const extend = () => t.app.get(PaySchedulesService).extend(companyId, id, '2027-02-10');
    const added = await Promise.all([extend(), extend()]);
    expect(added.sort()).toEqual([0, 3]);
    const periods = await periodsOf(id);
    expect(periods).toHaveLength(17);
    expect(periods.at(-1)).toEqual(['2028-02-01', '2028-03-01', '2028-02-29']);
    expect(periods.slice(1).map(([from]) => from)).toEqual(
      periods.slice(0, -1).map(([, to]) => to),
    );
  });

  it('move the pay day of periods that have not started, and of later ones', async () => {
    const id = await addSchedule(payroll);
    const change = { name: 'Salaries', payDayOffset: 5 };
    const { body } = await payroll.put(`${url}/${id}`).send(change).expect(200);
    expect(body).toEqual({ id, frequency: 'monthly', firstDay: '2026-10-01', ...change });
    itIs(t, '2026-12-10');
    await runJob();

    const payDays = (await periodsOf(id)).map(([, , payDay]) => payDay);
    expect(payDays.slice(0, 4)).toEqual(['2026-10-30', '2026-11-30', '2027-01-05', '2027-02-05']);
    expect(payDays.at(-1)).toBe('2028-01-05');

    const audited = await t.prisma.auditEntry.findFirst({
      where: { action: 'pay_schedule.updated' },
    });
    expect(audited!.details).toEqual({ from: { name: 'Monthly', payDayOffset: 0 }, to: change });
  });

  it('get the new pay day when it changes while the job is running', async () => {
    const id = await addSchedule(payroll);
    itIs(t, '2027-02-10');
    const change = (tx: Db) => tx.paySchedule.update({ where: { id }, data: { payDayOffset: 5 } });
    await overtakenBy(t.prisma, change, runJob);
    // The 5th of March is a Sunday.
    expect((await periodsOf(id)).at(-1)).toEqual(['2028-02-01', '2028-03-01', '2028-03-03']);
  });

  it('start on a day that works, and have a name of their own', async () => {
    const refused = async (change: object, status: number) =>
      (
        await payroll
          .post(url)
          .send({ ...input, ...change })
          .expect(status)
      ).body as unknown;
    expect(await refused({ frequency: 'monthly', firstDay: '2026-10-29' }, 422)).toMatchObject({
      code: 'validation_failed',
      errors: [{ path: 'firstDay' }],
    });
    for (const firstDay of ['2025-11-01', '2027-11-05']) {
      expect(await refused({ firstDay }, 422)).toMatchObject({ code: 'first_day_too_far' });
    }
    const id = await addSchedule(payroll);
    expect(await refused({ name: 'Monthly' }, 409)).toMatchObject({
      code: 'pay_schedule_name_taken',
    });
    await addSchedule(payroll, { name: 'Other' });
    await payroll.put(`${url}/${id}`).send({ name: 'Other', payDayOffset: 0 }).expect(409);
  });

  it('cannot have two periods for one day', async () => {
    const scheduleId = await addSchedule(payroll);
    const overlapping = t.prisma.payPeriod.create({
      data: {
        companyId,
        scheduleId,
        startDate: toDate('2026-10-31'),
        endDate: toDate('2026-11-01'),
        payDate: toDate('2026-10-30'),
      },
    });
    await expect(overlapping).rejects.toThrow(/pay_periods_no_overlap/);
  });

  it('are for payroll admins of the company only', async () => {
    const id = await addSchedule(payroll);
    const periods = `${url}/${id}/periods?from=2026-10-01&to=2026-11-01`;
    const change = { name: 'Mine', payDayOffset: 0 };
    const others = await signIn(t, companyId, 'company_admin', 'hr_partner');
    await others.get(url).expect(403);
    await others.get(periods).expect(403);
    await others.post(url).send(input).expect(403);
    await others.put(`${url}/${id}`).send(change).expect(403);
    await t.http().get(url).expect(401);

    const stranger = await signIn(t, (await t.make.company()).id, 'payroll_admin');
    expect((await stranger.get(url).expect(200)).body).toEqual({ items: [] });
    await stranger.get(periods).expect(404);
    await stranger.put(`${url}/${id}`).send(change).expect(404);
  });
});
