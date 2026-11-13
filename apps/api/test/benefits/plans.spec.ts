import type { BenefitPlanDetails } from '@crewledger/contracts';
import { startApp, type TestApp } from '../app';
import { lockPlan } from '../../src/modules/benefits/plans.service';
import { CompaniesService } from '../../src/modules/companies';
import { fernhill, type Fernhill } from '../approvals/fernhill';
import { at } from '../leave/helpers';
import { overtakenBy } from '../overtaken';
import { addPlan, enrol, GYM, HEALTH } from './helpers';

const url = '/api/app/benefit-plans';

describe('benefit plans', () => {
  let t: TestApp;
  let f: Fernhill;

  beforeAll(async () => {
    t = await startApp();
    await t.app.listen(0);
  });
  afterAll(() => t.stop());
  beforeEach(async () => {
    await t.reset();
    at(t, '2026-11-10T15:00:00Z');
    f = await fernhill(t);
  });
  afterEach(() => jest.restoreAllMocks());

  const save = (id: string, body: object) => f.ines.client.put(`${url}/${id}`).send(body);
  const events = async () =>
    (await t.prisma.outboxEvent.findMany({ where: { type: 'enrolment.changed' } })).map(
      ({ payload }) => payload,
    );

  it('are made by a company admin, and everyone can look at them', async () => {
    const { monthlyPremiumMinor, ...terms } = HEALTH;
    const { body: plan } = await f.ines.client.post(url).send(HEALTH).expect(201);
    expect(plan).toEqual({
      id: expect.any(String),
      ...terms,
      monthlyPremium: { amountMinor: monthlyPremiumMinor, currency: 'USD' },
    });
    await f.ines.client.post(url).send(GYM).expect(201);

    const { items } = (await f.petra.client.get(url).expect(200)).body as {
      items: BenefitPlanDetails[];
    };
    expect(items.map(({ code }) => code)).toEqual(['GYM', 'HEALTH']);
    const audited = await t.prisma.auditEntry.findFirstOrThrow({ where: { targetId: plan.id } });
    expect(audited).toMatchObject({ companyId: f.companyId, action: 'benefit_plan.created' });
    expect(JSON.stringify(audited.details)).not.toContain('29000');
  });

  it('are refused with terms that cannot be right', async () => {
    const cases: [object, string][] = [
      [{ code: 'health cover' }, 'code'],
      [{ employerShareBps: 10_001 }, 'employerShareBps'],
      [{ monthlyPremiumMinor: 0 }, 'monthlyPremiumMinor'],
      [{ activeTo: '2024-12-31' }, 'activeTo'],
    ];
    for (const [change, path] of cases) {
      const res = await f.ines.client.post(url).send({ ...HEALTH, ...change });
      expect([res.status, res.body.errors[0].path]).toEqual([422, path]);
    }
  });

  it('have a code of their own in the company, because it names the line on a payslip', async () => {
    const gym = await addPlan(t, f.companyId, GYM);
    await addPlan(t, f.companyId, HEALTH);
    const again = await f.ines.client.post(url).send(HEALTH).expect(409);
    expect(again.body).toMatchObject({ code: 'plan_code_taken', errors: [{ path: 'code' }] });
    await save(gym, { ...GYM, code: 'HEALTH' }).expect(409);

    const other = await fernhill(t);
    await other.ines.client.post(url).send(HEALTH).expect(201);
  });

  it('can change completely until someone chooses them', async () => {
    const id = await addPlan(t, f.companyId, HEALTH);
    const { body } = await save(id, { ...GYM, activeFrom: '2026-12-01' }).expect(200);
    expect(body).toMatchObject({ id, code: 'GYM', preTax: false, activeFrom: '2026-12-01' });
    expect(await events()).toEqual([]);
  });

  describe('with people in them', () => {
    let id: string;
    beforeEach(async () => {
      id = await addPlan(t, f.companyId, HEALTH);
      await enrol(t, f.petra.employee, id, '2026-01-01');
    });

    it('keep the terms that decide what is taken from pay', async () => {
      const changes = {
        code: 'CARE',
        kind: 'life',
        preTax: false,
        monthlyPremiumMinor: 300_00,
        employerShareBps: 4_000,
        activeFrom: '2024-12-01',
      };
      for (const [path, value] of Object.entries(changes)) {
        const res = await save(id, { ...HEALTH, [path]: value }).expect(409);
        expect(res.body).toMatchObject({ code: 'plan_in_use', errors: [{ path }] });
      }
      await save(id, { ...HEALTH, name: 'Health and dental' }).expect(200);
      expect(await events()).toEqual([]);
    });

    it('can end from today on, and go on for longer until then', async () => {
      const tooLate = await save(id, { ...HEALTH, activeTo: '2026-11-09' }).expect(409);
      expect(tooLate.body.code).toBe('plan_days_are_over');
      await save(id, { ...HEALTH, activeTo: '2027-01-01' }).expect(200);
      await save(id, { ...HEALTH, activeTo: '2027-07-01' }).expect(200);
      expect(await events()).toEqual([
        { employeeId: null, effectiveFrom: '2027-01-01', effectiveTo: null },
        { employeeId: null, effectiveFrom: '2027-01-01', effectiveTo: '2027-07-01' },
      ]);

      at(t, '2027-07-02T15:00:00Z');
      const res = await save(id, { ...HEALTH, activeTo: null }).expect(409);
      expect(res.body.code).toBe('plan_days_are_over');
    });

    describe('and one that comes after it', () => {
      const old = { ...HEALTH, activeTo: '2027-01-01' };
      const next = { ...HEALTH, code: 'HEALTH_2027', activeFrom: '2027-01-01' };
      let nextId: string;
      beforeEach(async () => {
        await save(id, old).expect(200);
        nextId = await addPlan(t, f.companyId, next);
      });

      it('do not go on for people who have chosen the next one', async () => {
        await enrol(t, f.petra.employee, nextId, '2027-01-01');
        for (const activeTo of ['2027-02-01', null]) {
          const res = await save(id, { ...old, activeTo }).expect(409);
          expect(res.body).toMatchObject({
            code: 'plan_was_replaced',
            errors: [{ path: 'activeTo' }],
          });
        }
        await save(id, { ...old, activeTo: '2026-12-01' }).expect(200);
      });

      it('go on when the next one is called off before it begins', async () => {
        await enrol(t, f.petra.employee, nextId, '2027-01-01');
        await save(nextId, { ...next, activeTo: next.activeFrom }).expect(200);
        await save(id, { ...old, activeTo: null }).expect(200);
        // And that cannot be turned around, for the same reason.
        const res = await save(nextId, next).expect(409);
        expect(res.body.code).toBe('plan_was_replaced');
      });

      it('go on for people in a plan of another kind, or who were in both already', async () => {
        const gym = await addPlan(t, f.companyId, GYM);
        const extra = await addPlan(t, f.companyId, { ...HEALTH, code: 'DENTAL' });
        await enrol(t, f.petra.employee, gym, '2027-01-01');
        await enrol(t, f.petra.employee, extra, '2026-06-01');
        await save(id, { ...old, activeTo: null }).expect(200);
      });

      it('go on when the one who chose the next plan has left', async () => {
        await enrol(t, f.petra.employee, nextId, '2027-01-01');
        const endOn = (day: string) =>
          t.prisma.employee.update({
            where: { id: f.petra.employee.id },
            data: { endDate: new Date(day) },
          });
        // Tomorrow, so it can still be taken back.
        await endOn('2026-11-11');
        await save(id, { ...old, activeTo: null }).expect(409);
        await endOn('2026-11-10');
        await save(id, { ...old, activeTo: null }).expect(200);
      });

      it('do not go on while another admin offers the next one after all', async () => {
        await enrol(t, f.petra.employee, nextId, '2027-01-01');
        await save(nextId, { ...next, activeTo: next.activeFrom }).expect(200);
        const res = await overtakenBy(
          t.prisma,
          async (tx) => {
            await t.app.get(CompaniesService).lock(tx, f.companyId);
            await tx.benefitPlan.update({ where: { id: nextId }, data: { activeTo: null } });
          },
          () => save(id, { ...old, activeTo: null }),
        );
        expect([res.status, res.body.code]).toEqual([409, 'plan_was_replaced']);
      });

      it('do not go on while someone is choosing the next one', async () => {
        const res = await overtakenBy(
          t.prisma,
          async (tx) => {
            await lockPlan(tx, f.companyId, nextId);
            await tx.benefitEnrolment.create({
              data: {
                companyId: f.companyId,
                employeeId: f.petra.employee.id,
                planId: nextId,
                effectiveFrom: new Date('2027-01-01'),
              },
            });
          },
          () => save(id, { ...old, activeTo: null }),
        );
        expect([res.status, res.body.code]).toEqual([409, 'plan_was_replaced']);
      });
    });

    it('do not get new terms while someone is choosing them', async () => {
      const gym = await addPlan(t, f.companyId, GYM);
      const res = await overtakenBy(
        t.prisma,
        (tx) =>
          tx.benefitEnrolment.create({
            data: {
              companyId: f.companyId,
              employeeId: f.petra.employee.id,
              planId: gym,
              effectiveFrom: new Date('2027-01-01'),
            },
          }),
        () => save(gym, { ...GYM, monthlyPremiumMinor: 45_00 }),
      );
      expect([res.status, res.body.code]).toEqual([409, 'plan_in_use']);
    });
  });

  it('are changed by nobody else, and do not exist for another company', async () => {
    const id = await addPlan(t, f.companyId, HEALTH);
    for (const { client } of [f.petra, f.hana, f.sol, f.greta]) {
      await client.post(url).send(GYM).expect(403);
      await client.put(`${url}/${id}`).send(GYM).expect(403);
    }
    await t.http().get(url).expect(401);
    const other = await fernhill(t);
    await other.ines.client.put(`${url}/${id}`).send(GYM).expect(404);
    expect((await other.petra.client.get(url).expect(200)).body).toEqual({ items: [] });
  });
});
