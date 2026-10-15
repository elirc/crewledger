import { startApp, type TestApp } from '../app';
import { fernhill, type Fernhill } from './fernhill';

describe('approval policies', () => {
  let t: TestApp;
  let f: Fernhill;

  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(() => t.stop());
  beforeEach(async () => {
    await t.reset();
    f = await fernhill(t);
  });

  const url = '/api/app/approval-policies/compensation_change';
  const defaultSteps = [{ kind: 'hr_partner' }, { kind: 'payroll_admin' }];
  const steps = [
    { kind: 'payroll_admin' },
    { kind: 'company_admin', when: { fact: 'increase_bps', above: 1500 } },
  ];

  it('start with the default chain', async () => {
    const res = await f.ines.client.get(url).expect(200);
    expect(res.body).toEqual({
      subjectType: 'compensation_change',
      active: false,
      steps: defaultSteps,
      defaultSteps,
    });
  });

  it('are saved, replaced and recorded in the audit log', async () => {
    const saved = { subjectType: 'compensation_change', active: true, steps, defaultSteps };
    const res = await f.ines.client.put(url).send({ active: true, steps }).expect(200);
    expect(res.body).toEqual(saved);
    await f.ines.client.put(url).send({ active: false, steps }).expect(200);
    expect((await f.ines.client.get(url)).body).toEqual({ ...saved, active: false });

    const policy = await t.prisma.approvalPolicy.findFirstOrThrow();
    const entries = await t.prisma.auditEntry.findMany({ orderBy: { id: 'asc' } });
    expect(entries).toMatchObject(
      [true, false].map((active) => ({
        companyId: f.companyId,
        actorId: f.ines.user.id,
        action: 'approval_policy.updated',
        targetId: policy.id,
        details: { subjectType: 'compensation_change', active, steps },
      })),
    );
  });

  it('belong to company admins, each in their own company', async () => {
    for (const person of [f.petra, f.owen, f.sol, f.greta]) {
      await person.client.get(url).expect(403);
      await person.client.put(url).send({ active: true, steps }).expect(403);
    }
    await t.http().get(url).expect(401);

    await f.ines.client.put(url).send({ active: true, steps }).expect(200);
    const other = await fernhill(t);
    const res = await other.ines.client.get(url).expect(200);
    expect(res.body).toMatchObject({ active: false, steps: defaultSteps });
  });

  it('always keep a payroll admin for payroll runs', async () => {
    const save = (chain: object[]) =>
      f.ines.client
        .put('/api/app/approval-policies/payroll_run')
        .send({ active: true, steps: chain });
    const when = { fact: 'increase_bps', above: 0 };
    for (const chain of [
      [{ kind: 'line_manager' }],
      [{ kind: 'line_manager' }, { kind: 'payroll_admin', when }],
    ]) {
      const res = await save(chain).expect(422);
      expect(res.body).toMatchObject({ code: 'step_required', errors: [{ path: 'steps' }] });
    }
    await save([{ kind: 'line_manager' }, { kind: 'payroll_admin' }]).expect(200);
  });

  it('are refused when some requests would have no approver, or for an unknown subject', async () => {
    await f.ines.client
      .put(url)
      .send({ active: true, steps: steps.slice(1) })
      .expect(422);
    await f.ines.client
      .put('/api/app/approval-policies/birthday')
      .send({ active: true, steps })
      .expect(422);
  });
});
