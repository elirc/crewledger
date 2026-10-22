import { toDate } from '@crewledger/dates';
import { AssigneeFinder } from '../../src/modules/approvals/assignee-finder';
import { Clock } from '../../src/platform/clock';
import { EventRegistry } from '../../src/platform/events';
import { startApp, type TestApp } from '../app';
import { ask, boxOf, decide, fernhill, stepFor, type Fernhill, type Person } from './fernhill';

describe('approval escalation', () => {
  let t: TestApp;
  let f: Fernhill;

  beforeAll(async () => {
    t = await startApp();
    // Two requests at the same time need a server that stays open between them.
    await t.app.listen(0);
  });
  afterAll(() => t.stop());
  beforeEach(async () => {
    await t.reset();
    at('2026-10-19T10:00:00Z');
    f = await fernhill(t);
  });
  afterEach(() => jest.restoreAllMocks());

  const at = (moment: string) =>
    jest.spyOn(t.app.get(Clock), 'now').mockReturnValue(new Date(moment));
  const run = () => t.app.get(EventRegistry).scan().scheduled.get('approvals.escalate')!.run();
  const name = ({ user }: Person) => ({ id: user.id, name: user.displayName });
  const asked = async () =>
    (
      await t.prisma.outboxEvent.findMany({
        where: { type: 'approval.requested' },
        orderBy: { id: 'asc' },
      })
    ).map(({ payload }) => (payload as { assigneeId: string }).assigneeId);

  // A Monday at 10:00. The default is 24 working hours: 7 today, 8 on Tuesday and on
  // Wednesday, and the last one on Thursday.
  const ALMOST = '2026-10-22T09:59:59Z';
  const DUE = '2026-10-22T10:00:00Z';
  const LATER = '2026-11-02T10:00:00Z';

  it('gives an overdue step to the manager of the assignee, once', async () => {
    await ask(t, f.petra, f.petra);
    const step = await stepFor(f.hana);
    at(ALMOST);
    await run();
    expect((await boxOf(f.hana, 'waiting')).items).toMatchObject([
      { steps: [{ escalatedFrom: null, dueAt: '2026-10-22T10:00:00.000Z' }] },
    ]);

    at(DUE);
    await Promise.all([run(), run()]);
    await run();
    at(LATER);
    await run();
    expect(await asked()).toEqual([f.hana.user.id, f.owen.user.id]);
    expect((await boxOf(f.owen, 'waiting')).items).toMatchObject([
      {
        stepId: step,
        steps: [{ assignee: name(f.owen), escalatedFrom: name(f.hana), dueAt: null }],
      },
    ]);
    expect(await t.prisma.approvalStep.findUniqueOrThrow({ where: { id: step } })).toMatchObject({
      escalatedAt: new Date(DUE),
    });

    await decide(f.hana, step).expect(403);
    await decide(f.owen, step).expect(204);
  });

  it('leaves out the days when the company is closed', async () => {
    const calendar = await t.prisma.holidayCalendar.create({
      data: {
        companyId: f.companyId,
        name: 'Fernhill',
        holidays: { create: [{ day: toDate('2026-10-20'), name: 'Founding day' }] },
      },
    });
    await t.prisma.holidayCalendarChoice.create({
      data: {
        companyId: f.companyId,
        calendarId: calendar.id,
        effectiveFrom: toDate('2026-01-01'),
      },
    });
    await ask(t, f.petra, f.petra);
    expect((await boxOf(f.hana, 'waiting')).items).toMatchObject([
      { steps: [{ dueAt: '2026-10-23T10:00:00.000Z' }] },
    ]);
  });

  it('skips a manager who made the request', async () => {
    await ask(t, f.owen, f.petra);
    at(DUE);
    await run();
    expect(await asked()).toEqual([f.hana.user.id, f.marta.user.id]);
  });

  it('leaves a step where it is when there is nobody above', async () => {
    await ask(t, f.marta, f.marta);
    const step = await stepFor(f.ines);
    at(DUE);
    await run();
    expect(await asked()).toEqual([f.ines.user.id]);
    await decide(f.ines, step).expect(204);
  });

  it('lets a step wait for as long as it takes without a limit', async () => {
    await ask(t, f.hana, f.petra, { subjectType: 'compensation_change' });
    at(LATER);
    await run();
    expect(await asked()).toEqual([f.sol.user.id]);
  });

  it('keeps a payroll run with payroll admins', async () => {
    await f.ines.client
      .put('/api/app/approval-policies/payroll_run')
      .send({ active: true, steps: [{ kind: 'payroll_admin', escalateAfterHours: 8 }] })
      .expect(200);
    const yusuf = await f.person('Yusuf', f.marta, { roles: ['payroll_admin'] });
    await ask(t, yusuf, undefined, { subjectType: 'payroll_run' });
    const zoe = await f.person('Zoe', f.marta, { roles: ['payroll_admin'] });
    at(DUE);
    await run();
    expect(await asked()).toEqual([f.greta.user.id, zoe.user.id]);
  });

  it('goes on with the others when one step fails, and tries that one again', async () => {
    const other = await fernhill(t);
    await ask(t, f.petra, f.petra);
    await ask(t, other.petra, other.petra);
    at(DUE);
    jest.spyOn(t.app.get(AssigneeFinder), 'above').mockRejectedValueOnce(new Error('broken'));
    await run();
    const first = [f.hana.user.id, other.hana.user.id, other.owen.user.id];
    expect(await asked()).toEqual(first);
    await run();
    expect(await asked()).toEqual([...first, f.owen.user.id]);
  });

  it('happens either before a decision or not at all', async () => {
    await ask(t, f.petra, f.petra);
    const step = await stepFor(f.hana);
    at(DUE);
    const [{ status }] = await Promise.all([decide(f.hana, step), run()]);
    const { assigneeId, decidedBy } = await t.prisma.approvalStep.findUniqueOrThrow({
      where: { id: step },
    });
    expect([
      { status: 204, assigneeId: f.hana.user.id, decidedBy: f.hana.user.id },
      { status: 403, assigneeId: f.owen.user.id, decidedBy: null },
    ]).toContainEqual({ status, assigneeId, decidedBy });
  });
});
