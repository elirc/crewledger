import type { Day } from '@crewledger/dates';
import type { Employee } from '@crewledger/db';
import { startApp, type TestApp } from '../app';
import { addSchedule, itIs, signIn, type Client } from './helpers';

describe('the schedule that pays someone', () => {
  let t: TestApp;
  let companyId: string;
  let petra: Employee;
  let payroll: Client;
  let monthly: string;
  let fortnightly: string;

  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(() => t.stop());

  // October was paid on Friday the 30th. The first fortnight was paid on 23 October, and the
  // second one, which ended on 1 November, will be on the 6th.
  beforeEach(async () => {
    await t.reset();
    itIs(t, '2026-11-03');
    companyId = (await t.make.company()).id;
    petra = await t.make.employee(companyId);
    payroll = await signIn(t, companyId, 'payroll_admin');
    monthly = await addSchedule(payroll);
    fortnightly = await addSchedule(payroll, {
      name: 'Fortnightly',
      frequency: 'fortnightly',
      firstDay: '2026-10-05',
      payDayOffset: 5,
    });
  });
  afterEach(() => jest.restoreAllMocks());

  const assign = (scheduleId: string | null, effectiveFrom: Day, id = petra.id, by = payroll) =>
    by.post(`/api/app/employees/${id}/pay-schedule-changes`).send({ scheduleId, effectiveFrom });
  const scheduleOf = async (id = petra.id) =>
    (await payroll.get(`/api/app/employees/${id}/pay-schedules`).expect(200)).body.items as unknown;
  const entry = (name: string, effectiveFrom: Day, effectiveTo: Day | null = null) => ({
    schedule: { id: name === 'Monthly' ? monthly : fortnightly, name },
    effectiveFrom,
    effectiveTo,
  });

  it('is there from a day on, and can be another one later', async () => {
    const first = await assign(monthly, '2026-10-01').expect(200);
    expect(first.body).toEqual({ items: [entry('Monthly', '2026-10-01')] });
    // In the middle of a month, which is then paid in two parts.
    await assign(fortnightly, '2026-11-16').expect(200);
    await assign(fortnightly, '2026-11-16').expect(200);
    expect(await scheduleOf()).toEqual([
      entry('Fortnightly', '2026-11-16'),
      entry('Monthly', '2026-10-01', '2026-11-16'),
    ]);

    const audited = await t.prisma.auditEntry.findMany({
      where: { targetId: petra.id },
      orderBy: { id: 'asc' },
    });
    expect(audited).toMatchObject([
      { companyId, action: 'pay_schedule.assigned', targetType: 'employee' },
      { details: { scheduleId: fortnightly, effectiveFrom: '2026-11-16' } },
    ]);
  });

  it('can be none, for someone who is paid in another way', async () => {
    await assign(null, '2026-11-01').expect(200);
    await assign(monthly, '2026-10-01').expect(200);
    await assign(null, '2026-11-01').expect(200);
    expect(await scheduleOf()).toEqual([entry('Monthly', '2026-10-01', '2026-11-01')]);
  });

  it('does not change for days whose pay day has come', async () => {
    await assign(monthly, '2026-10-01').expect(200);
    for (const scheduleId of [fortnightly, null]) {
      const res = await assign(scheduleId, '2026-10-31').expect(409);
      expect(res.body).toMatchObject({
        code: 'paid_by_other_schedule',
        errors: [{ path: 'effectiveFrom', message: 'Choose 2026-11-01 or a later day' }],
      });
    }
    // Nothing is taken away from the days that this schedule has paid.
    await assign(monthly, '2026-10-19').expect(200);
    await assign(fortnightly, '2026-11-01').expect(200);

    const luis = await t.make.employee(companyId);
    await assign(fortnightly, '2026-10-05', luis.id).expect(200);
    await assign(monthly, '2026-10-18', luis.id).expect(409);
    await assign(monthly, '2026-10-19', luis.id).expect(200);
    itIs(t, '2026-11-06');
    await assign(fortnightly, '2026-10-19', luis.id).expect(409);
  });

  it('can still be corrected before the pay day, also for days that have been', async () => {
    itIs(t, '2026-10-29');
    await assign(monthly, '2026-10-05').expect(200);
    await assign(fortnightly, '2026-10-05').expect(200);
    expect(await scheduleOf()).toEqual([entry('Fortnightly', '2026-10-05')]);
  });

  it('starts within the employment, and not before the first period', async () => {
    const early = await assign(fortnightly, '2026-10-04').expect(422);
    expect(early.body.code).toBe('before_first_period');
    const joiner = await t.make.employee(companyId, { startDate: '2026-11-09' });
    expect((await assign(monthly, '2026-11-08', joiner.id).expect(422)).body.code).toBe(
      'outside_employment',
    );
    await assign(monthly, '2026-11-09', joiner.id).expect(200);
  });

  it('goes on after the last day, so that nothing is lost when someone stays after all', async () => {
    const admin = await signIn(t, companyId, 'company_admin');
    const termination = `/api/app/employees/${petra.id}/termination`;
    await assign(monthly, '2026-10-01').expect(200);
    await admin.post(termination).send({ endDate: '2026-12-01', reason: 'resigned' }).expect(200);
    expect(await scheduleOf()).toEqual([entry('Monthly', '2026-10-01')]);

    await assign(fortnightly, '2026-11-16').expect(200);
    await assign(fortnightly, '2026-12-01').expect(422);
    await admin.delete(termination).expect(200);
    expect(await scheduleOf()).toEqual([
      entry('Fortnightly', '2026-11-16'),
      entry('Monthly', '2026-10-01', '2026-11-16'),
    ]);
  });

  it('is for payroll admins of the company only', async () => {
    const others = await signIn(t, companyId, 'company_admin', 'hr_partner');
    await assign(monthly, '2026-10-01', petra.id, others).expect(403);
    await others.get(`/api/app/employees/${petra.id}/pay-schedules`).expect(403);

    const elsewhere = (await t.make.company()).id;
    const stranger = await signIn(t, elsewhere, 'payroll_admin');
    await assign(monthly, '2026-10-01', petra.id, stranger).expect(404);
    await stranger.get(`/api/app/employees/${petra.id}/pay-schedules`).expect(404);
    const theirs = await t.make.employee(elsewhere);
    await assign(monthly, '2026-10-01', theirs.id, stranger).expect(404);
    expect(await t.prisma.payScheduleAssignment.count()).toBe(0);
  });
});
