import { ApprovalsService } from '../../src/modules/approvals';
import { PrismaService } from '../../src/platform/prisma.service';
import { startApp, type TestApp } from '../app';
import { actorOf, ask, boxOf, decide, fernhill, newId, stepFor, type Fernhill } from './fernhill';

describe('approvals', () => {
  let t: TestApp;
  let f: Fernhill;
  let approvals: ApprovalsService;

  beforeAll(async () => {
    t = await startApp();
    // Two requests at the same time need a server that stays open between them.
    await t.app.listen(0);
    approvals = t.app.get(ApprovalsService);
  });
  afterAll(() => t.stop());
  beforeEach(async () => {
    await t.reset();
    f = await fernhill(t);
  });

  const raise = () => ask(t, f.hana, f.petra, { subjectType: 'compensation_change' });
  const cancel = (companyId: string, { subjectType, subjectId }: Awaited<ReturnType<typeof ask>>) =>
    t.app
      .get(PrismaService)
      .transaction((tx) => approvals.cancel(tx, companyId, subjectType, subjectId));
  const events = async () =>
    (await t.prisma.outboxEvent.findMany({ orderBy: { id: 'asc' } })).map(({ type, payload }) => ({
      type,
      payload,
    }));

  it('pass every step before the owner of the subject hears about it', async () => {
    const subject = await raise();
    const first = await stepFor(f.sol);
    await decide(f.sol, first, { decision: 'approve', comment: ' Well earned ' }).expect(204);
    const second = await stepFor(f.greta);
    await decide(f.greta, second).expect(204);

    const request = await t.prisma.approvalRequest.findFirstOrThrow({
      include: { steps: { orderBy: { position: 'asc' } } },
    });
    expect(request).toMatchObject({ status: 'approved', completedAt: expect.any(Date) });
    expect(request.steps).toMatchObject([
      { status: 'approved', comment: 'Well earned', decidedAt: expect.any(Date) },
      { status: 'approved', comment: null },
    ]);
    const ids = { requestId: request.id, ...subject };
    expect(await events()).toEqual([
      {
        type: 'approval.requested',
        payload: { ...ids, stepId: first, assigneeId: f.sol.user.id },
      },
      {
        type: 'approval.requested',
        payload: { ...ids, stepId: second, assigneeId: f.greta.user.id },
      },
      {
        type: 'approval.completed',
        payload: { ...ids, requestedBy: f.hana.user.id, outcome: 'approved' },
      },
    ]);
  });

  it('end at the first rejection, which needs a reason', async () => {
    await raise();
    const step = await stepFor(f.sol);
    const res = await decide(f.sol, step, { decision: 'reject' }).expect(422);
    expect(res.body.errors).toEqual([{ path: 'comment', message: 'Say why you reject it' }]);

    await decide(f.sol, step, { decision: 'reject', comment: 'Not this year' }).expect(204);
    expect((await boxOf(f.greta, 'waiting')).items).toEqual([]);
    const { items } = await boxOf(f.hana, 'sent');
    expect(items[0]).toMatchObject({
      status: 'rejected',
      steps: [{ status: 'rejected', comment: 'Not this year' }, { status: 'skipped' }],
    });
    expect((await events()).at(-1)).toMatchObject({ payload: { outcome: 'rejected' } });
  });

  it('can only be decided by the person who was asked', async () => {
    await raise();
    const step = await stepFor(f.sol);
    for (const person of [f.owen, f.hana, f.petra, f.greta, f.ines]) {
      await decide(person, step).expect(403);
    }
    await t.http().post(`/api/app/approvals/${step}/decide`).expect(401);
    expect((await t.prisma.approvalStep.findUniqueOrThrow({ where: { id: step } })).status).toBe(
      'waiting',
    );
  });

  it('do not exist for another company', async () => {
    const subject = await raise();
    const step = await stepFor(f.sol);
    const other = await fernhill(t);
    await decide(other.sol, step).expect(404);
    await decide(other.ines, step).expect(404);
    for (const box of ['waiting', 'sent', 'done'] as const) {
      expect((await boxOf(other.sol, box)).items).toEqual([]);
    }
    await cancel(other.companyId, subject);
    await decide(f.sol, step).expect(204);
  });

  it('are never decided by the person who asked or whom they are about', async () => {
    await raise();
    const id = await stepFor(f.sol);
    // Not how a step is given out. It has to hold even when one ends up with them.
    for (const person of [f.hana, f.petra]) {
      await t.prisma.approvalStep.update({ where: { id }, data: { assigneeId: person.user.id } });
      const res = await decide(person, id).expect(403);
      expect(res.body.code).toBe('own_request');
    }
  });

  it('are out of reach once the approver has left', async () => {
    await raise();
    const id = await stepFor(f.sol);
    await t.prisma.employee.update({
      where: { id: f.sol.employee.id },
      data: { endDate: new Date(new Date().toISOString().slice(0, 10)) },
    });
    await decide(f.sol, id).expect(403);
    expect((await boxOf(f.sol, 'waiting')).items).toEqual([]);
  });

  it('of a payroll run need the role on the day they are decided', async () => {
    const yusuf = await f.person('Yusuf', f.marta, { roles: ['payroll_admin'] });
    const { subjectType, subjectId } = await ask(t, yusuf, undefined, {
      subjectType: 'payroll_run',
    });
    const step = await stepFor(f.greta);
    await t.prisma.userRole.deleteMany({ where: { userId: f.greta.user.id } });
    await decide(f.greta, step).expect(403);
    const greta = await actorOf(t, f.greta);
    expect(await approvals.isWaitingFor(greta, subjectType, subjectId)).toBe(false);
  });

  it('are decided once, also when two answers arrive together', async () => {
    await raise();
    const step = await stepFor(f.sol);
    const answers = await Promise.all([
      decide(f.sol, step),
      decide(f.sol, step, { decision: 'reject', comment: 'No' }),
    ]);
    expect(answers.map((res) => res.status).sort()).toEqual([204, 409]);
    const again = await decide(f.sol, step).expect(409);
    expect(again.body.code).toBe('step_not_waiting');
    const decided = { decidedAt: { not: null } };
    expect(await t.prisma.approvalStep.count({ where: decided })).toBe(1);
  });

  it('can be withdrawn while they wait, and asked for again', async () => {
    const subject = await raise();
    const step = await stepFor(f.sol);
    await expect(ask(t, f.hana, f.petra, subject)).rejects.toMatchObject({
      code: 'approval_waiting',
    });
    await cancel(f.companyId, subject);
    await cancel(f.companyId, subject);
    await decide(f.sol, step).expect(409);
    expect((await events()).filter(({ type }) => type === 'approval.completed')).toEqual([]);

    await ask(t, f.hana, f.petra, subject);
    await decide(f.sol, await stepFor(f.sol), { decision: 'reject', comment: 'No' }).expect(204);
    await expect(cancel(f.companyId, subject)).rejects.toMatchObject({
      status: 409,
      code: 'approval_completed',
    });
    await cancel(f.companyId, { subjectType: 'timesheet', subjectId: newId() });
  });

  it('are either decided or withdrawn when both happen together', async () => {
    const subject = await ask(t, f.petra, f.petra);
    const step = await stepFor(f.hana);
    const [decision, cancelled] = await Promise.all([
      decide(f.hana, step),
      cancel(f.companyId, subject).then(
        () => true,
        (error: { code: string }) => error.code,
      ),
    ]);
    const { status } = await t.prisma.approvalRequest.findFirstOrThrow();
    const completed = (await events()).filter(({ type }) => type === 'approval.completed');
    const decisionWon = {
      decision: 204,
      cancelled: 'approval_completed',
      status: 'approved',
      completed: 1,
    };
    const cancelWon = { decision: 409, cancelled: true, status: 'cancelled', completed: 0 };
    expect([decisionWon, cancelWon]).toContainEqual({
      decision: decision.status,
      cancelled,
      status,
      completed: completed.length,
    });
  });

  it('tell the owner of the subject whom it waits for', async () => {
    const { subjectType, subjectId } = await raise();
    const waitsFor = async (person: typeof f.sol) =>
      approvals.isWaitingFor(await actorOf(t, person), subjectType, subjectId);
    expect(await waitsFor(f.sol)).toBe(true);
    expect(await waitsFor(f.greta)).toBe(false);
    await decide(f.sol, await stepFor(f.sol)).expect(204);
    expect(await waitsFor(f.sol)).toBe(false);
    expect(await waitsFor(f.greta)).toBe(true);
  });

  describe('in a list', () => {
    it('show who asked, who has to decide and where to look', async () => {
      const subject = await ask(t, f.petra, f.petra, {
        summary: 'Time off for Petra',
        link: '/leave/1',
      });
      const { items, nextCursor } = await boxOf(f.hana, 'waiting');
      const name = ({ user }: typeof f.hana) => ({ id: user.id, name: user.displayName });
      expect(nextCursor).toBeNull();
      expect(items).toEqual([
        {
          id: expect.any(String),
          ...subject,
          summary: 'Time off for Petra',
          link: '/leave/1',
          status: 'waiting',
          requestedBy: name(f.petra),
          requestedAt: expect.any(String),
          stepId: items[0]!.steps[0]!.id,
          onBehalfOf: null,
          steps: [
            {
              id: expect.any(String),
              kind: 'line_manager',
              status: 'waiting',
              assignee: name(f.hana),
              escalatedFrom: null,
              dueAt: expect.any(String),
              decidedAt: null,
              decidedBy: null,
              comment: null,
            },
          ],
        },
      ]);
      expect((await boxOf(f.petra, 'sent')).items).toMatchObject([{ ...subject, stepId: null }]);
      expect((await boxOf(f.petra, 'waiting')).items).toEqual([]);

      await decide(f.hana, items[0]!.stepId!).expect(204);
      expect((await boxOf(f.hana, 'waiting')).items).toEqual([]);
      expect((await boxOf(f.hana, 'done')).items).toMatchObject([
        { ...subject, status: 'approved', stepId: items[0]!.stepId },
      ]);
    });

    it('show the words of others only while the request waits for the reader', async () => {
      await raise();
      await decide(f.sol, await stepFor(f.sol), {
        decision: 'approve',
        comment: 'Fits the budget',
      }).expect(204);
      const commentsFor = async (person: typeof f.sol, box: 'waiting' | 'sent' | 'done') =>
        (await boxOf(person, box)).items[0]!.steps.map((step) => step.comment);
      expect(await commentsFor(f.greta, 'waiting')).toEqual(['Fits the budget', null]);

      await decide(f.greta, await stepFor(f.greta), {
        decision: 'reject',
        comment: 'Not before January',
      }).expect(204);
      const all = ['Fits the budget', 'Not before January'];
      expect(await commentsFor(f.hana, 'sent')).toEqual(all);
      expect(await commentsFor(f.sol, 'done')).toEqual(['Fits the budget', undefined]);
      expect(await commentsFor(f.greta, 'done')).toEqual([undefined, 'Not before January']);
    });

    it('come in pages, the first one sent first', async () => {
      const luis = await f.person('Luis', f.hana);
      const subjects = [];
      for (const person of [f.petra, luis, f.petra]) {
        subjects.push((await ask(t, person, person)).subjectId);
      }
      const page = async (cursor?: string) => {
        const { items, nextCursor } = await boxOf(
          f.hana,
          'waiting',
          `&limit=2${cursor ? `&cursor=${cursor}` : ''}`,
        );
        return { found: items.map((item) => item.subjectId), nextCursor, items };
      };
      const first = await page();
      expect(first.found).toEqual(subjects.slice(0, 2));
      // Deciding the last one on the page must not make the next page skip one.
      await decide(f.hana, first.items[1]!.stepId!).expect(204);
      const second = await page(first.nextCursor!);
      expect(second).toMatchObject({ found: subjects.slice(2), nextCursor: null });

      const sent = await boxOf(f.petra, 'sent', '&limit=1');
      expect(sent.items[0]!.subjectId).toBe(subjects[2]);
      const older = await boxOf(f.petra, 'sent', `&limit=1&cursor=${sent.nextCursor}`);
      expect(older.items[0]!.subjectId).toBe(subjects[0]);
      expect(older.nextCursor).toBeNull();
    });

    it('need a box and a real cursor', async () => {
      await f.hana.client.get('/api/app/approvals').expect(422);
      await f.hana.client.get('/api/app/approvals?box=waiting&cursor=x').expect(422);
      await t.http().get('/api/app/approvals?box=waiting').expect(401);
    });
  });
});
