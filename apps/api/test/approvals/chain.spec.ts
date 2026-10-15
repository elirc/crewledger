import type { ApprovalSubjectType } from '@crewledger/contracts';
import { startApp, type TestApp } from '../app';
import { ask, boxOf, decide, fernhill, stepFor, type Fernhill, type Person } from './fernhill';

describe('who is asked', () => {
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

  const policy = (subjectType: ApprovalSubjectType, steps: object[], active = true) =>
    f.ines.client
      .put(`/api/app/approval-policies/${subjectType}`)
      .send({ active, steps })
      .expect(200);
  /** The first names of everyone who has a step waiting, one for each step. */
  const asked = async () => {
    const steps = await t.prisma.approvalStep.findMany({
      where: { status: 'waiting' },
      include: { assignee: { include: { employee: true } } },
      orderBy: { id: 'asc' },
    });
    return steps.map((step) => step.assignee!.employee!.firstName);
  };
  const leave = (person: Person) => ask(t, person, person);

  it('is the line manager for leave, without a policy', async () => {
    await leave(f.petra);
    expect(await asked()).toEqual(['Hana']);
  });

  it('is an HR partner and then a payroll admin for pay, without a policy', async () => {
    await ask(t, f.hana, f.petra, { subjectType: 'compensation_change' });
    expect(await asked()).toEqual(['Sol']);
    await decide(f.sol, await stepFor(f.sol)).expect(204);
    expect(await asked()).toEqual(['Greta']);
  });

  it('is another payroll admin for a payroll run', async () => {
    const yusuf = await f.person('Yusuf', f.marta, { roles: ['payroll_admin'] });
    await ask(t, f.greta, undefined, { subjectType: 'payroll_run' });
    await ask(t, yusuf, undefined, { subjectType: 'payroll_run' });
    expect(await asked()).toEqual(['Yusuf', 'Greta']);
  });

  it('is never someone else than a payroll admin for a payroll run', async () => {
    const run = () => ask(t, f.greta, undefined, { subjectType: 'payroll_run' });
    await expect(run()).rejects.toMatchObject({ status: 409, code: 'no_approver' });
    await f.person('Yusuf', f.marta, { roles: ['payroll_admin'] });
    await run();
    expect(await asked()).toEqual(['Yusuf']);
  });

  it('is who the company chose, as long as its policy is active', async () => {
    const steps = [{ kind: 'managers_manager' }, { kind: 'company_admin' }];
    await policy('leave_request', steps);
    await leave(f.petra);
    expect(await asked()).toEqual(['Owen']);
    await policy('leave_request', steps, false);
    await leave(f.hana);
    expect(await asked()).toEqual(['Owen', 'Owen']);
    await leave(f.owen);
    expect(await asked()).toEqual(['Owen', 'Owen', 'Marta']);
  });

  it('depends on a condition, and an unknown fact counts as met', async () => {
    await policy('compensation_change', [
      { kind: 'company_admin', when: { fact: 'increase_bps', above: 1000 } },
      { kind: 'payroll_admin' },
    ]);
    const raise = (increase_bps?: number) =>
      ask(t, f.hana, f.petra, {
        subjectType: 'compensation_change',
        facts: { increase_bps },
      });
    await raise(1000);
    await raise(1001);
    await raise();
    expect(await asked()).toEqual(['Greta', 'Ines', 'Ines']);
  });

  it('is not the person who asks, but someone above them', async () => {
    await policy('compensation_change', [{ kind: 'line_manager' }]);
    await ask(t, f.hana, f.petra, { subjectType: 'compensation_change' });
    expect(await asked()).toEqual(['Owen']);
  });

  it('is not the person it is about either', async () => {
    // Greta is the only payroll admin, so her own raise goes up her line.
    await policy('compensation_change', [{ kind: 'payroll_admin' }]);
    await ask(t, f.sol, f.greta, { subjectType: 'compensation_change' });
    expect(await asked()).toEqual(['Marta']);
  });

  it('is a different person for every step', async () => {
    await policy('compensation_change', [{ kind: 'line_manager' }, { kind: 'managers_manager' }]);
    await ask(t, f.hana, f.petra, { subjectType: 'compensation_change' });
    expect(await asked()).toEqual(['Owen']);
    await decide(f.owen, await stepFor(f.owen)).expect(204);
    expect(await asked()).toEqual(['Marta']);
  });

  it('is someone else for the second step when one person has both roles', async () => {
    const { user } = f.greta;
    const { departmentId } = await t.prisma.hrPartnerDepartment.findFirstOrThrow();
    await t.prisma.userRole.deleteMany({ where: { role: 'hr_partner' } });
    await t.prisma.userRole.create({ data: { userId: user.id, role: 'hr_partner' } });
    await t.prisma.hrPartnerDepartment.create({
      data: { companyId: f.companyId, userId: user.id, departmentId },
    });
    await ask(t, f.hana, f.petra, { subjectType: 'compensation_change' });
    expect(await asked()).toEqual(['Greta']);
    await decide(f.greta, await stepFor(f.greta)).expect(204);
    expect(await asked()).toEqual(['Owen']);
  });

  it('is nobody when everyone who is left has approved it already', async () => {
    await policy('leave_request', [{ kind: 'line_manager' }, { kind: 'company_admin' }]);
    await t.prisma.managerAssignment.updateMany({
      where: { employeeId: f.ines.employee.id },
      data: { supersededAt: new Date() },
    });
    const nina = await f.person('Nina', f.ines);
    await leave(nina);
    const step = await stepFor(f.ines);
    const res = await decide(f.ines, step).expect(409);
    expect(res.body.code).toBe('no_approver');
    expect(await stepFor(f.ines)).toBe(step);

    await f.person('Dele', undefined, { roles: ['company_admin'] });
    await decide(f.ines, step).expect(204);
    expect(await asked()).toEqual(['Dele']);
  });

  it('is a company admin when there is no manager', async () => {
    await leave(f.marta);
    expect(await asked()).toEqual(['Ines']);
  });

  it('is a company admin when the only manager above asks', async () => {
    await policy('timesheet', [{ kind: 'managers_manager' }]);
    await ask(t, f.marta, f.owen, { subjectType: 'timesheet' });
    expect(await asked()).toEqual(['Ines']);
  });

  it('is nobody when the only company admin has no manager and asks', async () => {
    await t.prisma.managerAssignment.updateMany({
      where: { employeeId: f.ines.employee.id },
      data: { supersededAt: new Date() },
    });
    await expect(leave(f.ines)).rejects.toMatchObject({ status: 409, code: 'no_approver' });
    expect(await t.prisma.approvalRequest.count()).toBe(0);
  });

  it('is the one with the fewest steps waiting', async () => {
    const yusuf = await f.person('Yusuf', f.marta, { roles: ['payroll_admin'] });
    await policy('leave_request', [{ kind: 'payroll_admin' }]);
    for (const person of [f.petra, f.hana, f.owen]) await leave(person);
    expect(await asked()).toEqual(['Greta', 'Yusuf', 'Greta']);

    // What someone has decided no longer counts.
    const { items } = await boxOf(f.greta, 'waiting');
    for (const { stepId } of items) await decide(f.greta, stepId!).expect(204);
    await leave(f.sol);
    expect(await asked()).toEqual(['Yusuf', 'Greta']);
    expect((await boxOf(yusuf, 'waiting')).items).toHaveLength(1);
  });

  it('is decided when the turn of a step comes, not when the request starts', async () => {
    await policy('leave_request', [{ kind: 'hr_partner' }, { kind: 'line_manager' }]);
    await leave(f.petra);
    const { id: companyId } = await t.prisma.company.findFirstOrThrow();
    const today = new Date(new Date().toISOString().slice(0, 10));
    await t.prisma.managerAssignment.updateMany({
      where: { employeeId: f.petra.employee.id },
      data: { effectiveTo: today },
    });
    await t.prisma.managerAssignment.create({
      data: {
        companyId,
        employeeId: f.petra.employee.id,
        managerId: f.owen.employee.id,
        effectiveFrom: today,
      },
    });
    await decide(f.sol, await stepFor(f.sol)).expect(204);
    expect(await asked()).toEqual(['Owen']);
  });
});
