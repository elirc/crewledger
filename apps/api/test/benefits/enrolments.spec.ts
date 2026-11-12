import type { EnrolmentList } from '@crewledger/contracts';
import type { Day } from '@crewledger/dates';
import { startApp, type TestApp } from '../app';
import { fernhill, type Fernhill, type Person } from '../approvals/fernhill';
import { at } from '../leave/helpers';
import { overtakenBy } from '../overtaken';
import { addPlan, addWindow, enrol, GYM, HEALTH } from './helpers';

describe('enrolments', () => {
  let t: TestApp;
  let f: Fernhill;
  let health: string;
  let gym: string;

  beforeAll(async () => {
    t = await startApp();
    await t.app.listen(0);
  });
  afterAll(() => t.stop());
  // The window is open. Everyone has worked here since 2024.
  beforeEach(async () => {
    await t.reset();
    at(t, '2026-11-10T15:00:00Z');
    f = await fernhill(t);
    health = await addPlan(t, f.companyId, HEALTH);
    gym = await addPlan(t, f.companyId, GYM);
    await addWindow(t, f.companyId, '2026-11-09', '2026-11-21', '2027-01-01');
  });
  afterEach(() => jest.restoreAllMocks());

  const urlFor = ({ employee }: Pick<Person, 'employee'>) =>
    `/api/app/employees/${employee.id}/enrolments`;
  const choose = ({ client }: Person, planId: string, enrolled = true) =>
    client.post('/api/app/enrolments').send({ planId, enrolled });
  const chosen = async (person: Person, planId: string, enrolled = true) =>
    summary((await choose(person, planId, enrolled).expect(200)).body);
  const read = async (person: Person) =>
    (await person.client.get(urlFor(person)).expect(200)).body as EnrolmentList;
  const enrolled = async (person: Person) => summary(await read(person));
  const summary = ({ items }: EnrolmentList) =>
    items.map(({ plan, from, to }) => [plan.code, from, to]);
  const refusal = async (person: Person, planId: string, enrolled = true) =>
    (await choose(person, planId, enrolled).expect(409)).body.code as string;
  const events = async () =>
    (
      await t.prisma.outboxEvent.findMany({
        where: { type: 'enrolment.changed' },
        orderBy: { id: 'asc' },
      })
    ).map(({ payload }) => payload);

  /** Someone who started, or is going to start, on this day. */
  const newcomer = async (startDate: Day): Promise<Person> => {
    const employee = await t.make.employee(f.companyId, { startDate });
    const user = await t.make.user(f.companyId, { employee });
    return { employee, user, client: await t.as(user) };
  };

  describe('in a window', () => {
    it('start on the day that the window says', async () => {
      const res = await choose(f.petra, health).expect(200);
      expect(res.body).toEqual({
        items: [
          {
            plan: { id: health, code: 'HEALTH', name: 'Health cover', kind: 'health' },
            from: '2027-01-01',
            to: null,
          },
        ],
        choosing: { startsOn: '2027-01-01', closesOn: '2026-11-21' },
      });
      expect(await chosen(f.petra, gym)).toEqual([
        ['GYM', '2027-01-01', null],
        ['HEALTH', '2027-01-01', null],
      ]);
      const { id: employeeId } = f.petra.employee;
      const event = { employeeId, effectiveFrom: '2027-01-01', effectiveTo: null };
      expect(await events()).toEqual([event, event]);
    });

    it('can be left from that day on, and gone back to without a gap', async () => {
      await enrol(t, f.petra.employee, health, '2026-01-01');
      expect(await chosen(f.petra, health, false)).toEqual([
        ['HEALTH', '2026-01-01', '2027-01-01'],
      ]);
      expect(await chosen(f.petra, health)).toEqual([['HEALTH', '2026-01-01', null]]);
      expect(await events()).toHaveLength(2);
      // What we believed before is still there.
      expect(await t.prisma.benefitEnrolment.count({ where: { supersededAt: null } })).toBe(2);
      expect(await t.prisma.benefitEnrolment.count()).toBe(3);
    });

    it('do not change when somebody sends the same choice twice', async () => {
      await enrol(t, f.petra.employee, health, '2026-01-01');
      await chosen(f.petra, health);
      await chosen(f.petra, gym, false);
      expect(await events()).toEqual([]);
      expect(await t.prisma.benefitEnrolment.count()).toBe(1);
    });

    it('are one per plan, also for two requests at once', async () => {
      const both = await Promise.all([choose(f.petra, health), choose(f.petra, health)]);
      expect(both.map(({ status }) => status)).toEqual([200, 200]);
      expect(await events()).toHaveLength(1);
      expect(await enrolled(f.petra)).toEqual([['HEALTH', '2027-01-01', null]]);
      await expect(enrol(t, f.petra.employee, health, '2026-06-01')).rejects.toThrow();
    });

    it('cannot be changed on the day it closes', async () => {
      at(t, '2026-11-20T23:59:00Z');
      await chosen(f.petra, health);
      at(t, '2026-11-21T00:00:00Z');
      expect(await refusal(f.petra, health, false)).toBe('enrolment_closed');
      expect(await refusal(f.petra, gym)).toBe('enrolment_closed');
      expect(await read(f.petra)).toMatchObject({ choosing: null });
    });
  });

  describe('of someone new', () => {
    it('start on the day of the choice, for 30 days', async () => {
      // The open window would make them wait until January.
      const luis = await newcomer('2026-11-02');
      expect(await chosen(luis, health)).toEqual([['HEALTH', '2026-11-10', null]]);
      at(t, '2026-12-01T15:00:00Z');
      expect(await chosen(luis, gym)).toEqual([
        ['HEALTH', '2026-11-10', null],
        ['GYM', '2026-12-01', null],
      ]);
      expect(await chosen(luis, health, false)).toEqual([
        ['HEALTH', '2026-11-10', '2026-12-01'],
        ['GYM', '2026-12-01', null],
      ]);
      // Nobody was in the gym for a day, so nothing stays behind.
      expect(await chosen(luis, gym, false)).toEqual([['HEALTH', '2026-11-10', '2026-12-01']]);
      at(t, '2026-12-02T15:00:00Z');
      expect(await refusal(luis, gym)).toBe('enrolment_closed');
    });

    it('start on the first day of work when they choose before it', async () => {
      const nina = await newcomer('2026-12-07');
      expect(await chosen(nina, health)).toEqual([['HEALTH', '2026-12-07', null]]);
    });
  });

  it('wait for a plan that starts later, and are refused for one that is over by then', async () => {
    const life = await addPlan(t, f.companyId, {
      ...HEALTH,
      code: 'LIFE',
      kind: 'life',
      activeFrom: '2027-03-01',
    });
    expect(await chosen(f.petra, life)).toEqual([['LIFE', '2027-03-01', null]]);
    // They were never in it.
    expect(await chosen(f.petra, life, false)).toEqual([]);

    const old = { ...HEALTH, code: 'OLD', activeTo: '2027-01-01' };
    expect(await refusal(f.petra, await addPlan(t, f.companyId, old))).toBe('plan_not_offered');
  });

  it('end with the plan, and go on when it does', async () => {
    await enrol(t, f.petra.employee, health, '2026-01-01');
    const endOn = (activeTo: Day | null) =>
      f.ines.client
        .put(`/api/app/benefit-plans/${health}`)
        .send({ ...HEALTH, activeTo })
        .expect(200);
    await endOn('2026-12-01');
    expect(await enrolled(f.petra)).toEqual([['HEALTH', '2026-01-01', '2026-12-01']]);
    await endOn(null);
    expect(await enrolled(f.petra)).toEqual([['HEALTH', '2026-01-01', null]]);
  });

  it('show someone that the old plan goes on after all, when they choose the next one', async () => {
    await t.prisma.benefitPlan.update({
      where: { id: health },
      data: { activeTo: new Date('2027-01-01') },
    });
    await enrol(t, f.petra.employee, health, '2026-01-01');
    const next = { ...HEALTH, code: 'HEALTH_2027', activeFrom: '2027-01-01' };
    const nextId = await addPlan(t, f.companyId, next);
    const res = await overtakenBy(
      t.prisma,
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM benefit_plans WHERE id = ${health}::uuid FOR UPDATE`;
        await tx.benefitPlan.update({ where: { id: health }, data: { activeTo: null } });
      },
      () => choose(f.petra, nextId),
    );
    // The window is still open, so Petra can leave one of them.
    expect(summary(res.body)).toEqual([
      ['HEALTH', '2026-01-01', null],
      ['HEALTH_2027', '2027-01-01', null],
    ]);
  });

  it('are none in a plan that was called off, and nobody can choose it', async () => {
    const next = { ...HEALTH, code: 'HEALTH_2027', activeFrom: '2027-01-01' };
    const nextId = await addPlan(t, f.companyId, next);
    expect(await chosen(f.petra, nextId)).toEqual([['HEALTH_2027', '2027-01-01', null]]);
    await f.ines.client
      .put(`/api/app/benefit-plans/${nextId}`)
      .send({ ...next, activeTo: next.activeFrom })
      .expect(200);
    expect(await enrolled(f.petra)).toEqual([]);
    expect(await refusal(f.hana, nextId)).toBe('plan_not_offered');
  });

  describe('of someone who leaves', () => {
    const termination = ({ employee }: Person) => `/api/app/employees/${employee.id}/termination`;
    const leave = (person: Person, endDate: Day) =>
      f.ines.client.post(termination(person)).send({ endDate, reason: 'resigned' }).expect(200);

    it('end on that day, and come back when they stay after all', async () => {
      await enrol(t, f.petra.employee, health, '2026-01-01');
      await chosen(f.petra, gym);
      await leave(f.petra, '2026-12-16');
      // Payroll must not have to wait for a job, so nothing was delivered yet.
      expect(await enrolled(f.petra)).toEqual([['HEALTH', '2026-01-01', '2026-12-16']]);
      await t.flushOutbox();
      expect(await enrolled(f.petra)).toEqual([['HEALTH', '2026-01-01', '2026-12-16']]);

      await f.ines.client.delete(termination(f.petra)).expect(200);
      await t.flushOutbox();
      expect(await enrolled(f.petra)).toEqual([
        ['HEALTH', '2026-01-01', null],
        ['GYM', '2027-01-01', null],
      ]);
    });

    it('do not come back when they left the plan in the meantime', async () => {
      await enrol(t, f.petra.employee, health, '2026-01-01');
      await leave(f.petra, '2027-02-01');
      expect(await chosen(f.petra, health, false)).toEqual([
        ['HEALTH', '2026-01-01', '2027-01-01'],
      ]);
      await f.ines.client.delete(termination(f.petra)).expect(200);
      expect(await enrolled(f.petra)).toEqual([['HEALTH', '2026-01-01', '2027-01-01']]);
    });

    it('cannot be chosen for a day after the last one', async () => {
      await leave(f.petra, '2027-01-01');
      expect(await refusal(f.petra, health)).toBe('leaving_before');
      expect(await read(f.petra)).toEqual({ items: [], choosing: null });
    });

    it('are not chosen while the last day is being recorded', async () => {
      const res = await overtakenBy(
        t.prisma,
        (tx) =>
          tx.employee.update({
            where: { id: f.petra.employee.id },
            data: { endDate: new Date('2026-12-16') },
          }),
        () => choose(f.petra, health),
      );
      expect([res.status, res.body.code]).toEqual([409, 'leaving_before']);
    });
  });

  describe('are private', () => {
    beforeEach(() => enrol(t, f.petra.employee, health, '2026-01-01'));

    it('for the person, their HR partner and payroll', async () => {
      for (const { client } of [f.sol, f.greta]) {
        const { body } = await client.get(urlFor(f.petra)).expect(200);
        expect(summary(body)).toEqual([['HEALTH', '2026-01-01', null]]);
        // What Petra could do now is her business.
        expect(body).not.toHaveProperty('choosing');
      }
      // Sol only looks after the warehouse.
      await f.sol.client.get(urlFor(f.greta)).expect(403);
    });

    it('and not for managers, colleagues, company admins or people who left', async () => {
      for (const { client } of [f.hana, f.owen, f.marta, f.ines]) {
        await client.get(urlFor(f.petra)).expect(403);
      }
      await t.http().get(urlFor(f.petra)).expect(401);
      const gone = await f.person('Luis', f.hana, { endDate: '2026-11-01' });
      await gone.client.get(urlFor(gone)).expect(403);
      await choose(gone, gym).expect(403);
    });

    it('also in events and in the audit log', async () => {
      const entries = await t.prisma.auditEntry.count();
      await chosen(f.petra, gym);
      await chosen(f.petra, health, false);
      expect(await t.prisma.auditEntry.count()).toBe(entries);
      const said = JSON.stringify(await events());
      expect(said).not.toContain(gym);
      expect(said).not.toContain(health);
    });

    it('from other companies', async () => {
      const other = await fernhill(t);
      await other.greta.client.get(urlFor(f.petra)).expect(404);
      await choose(other.petra, health).expect(404);
      await f.petra.client.get('/api/app/employees/not-an-id/enrolments').expect(422);
    });
  });

  it('need an employee record', async () => {
    const outsider = await t.as(await t.make.user(f.companyId, { roles: ['company_admin'] }));
    await outsider.post('/api/app/enrolments').send({ planId: health, enrolled: true }).expect(404);
  });
});
