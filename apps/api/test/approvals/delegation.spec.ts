import type { ApprovalSubjectType } from '@crewledger/contracts';
import { toDate } from '@crewledger/dates';
import { ApprovalsService } from '../../src/modules/approvals';
import { Clock } from '../../src/platform/clock';
import { startApp, type TestApp } from '../app';
import {
  actorOf,
  ask,
  boxOf,
  decide,
  fernhill,
  stepFor,
  type Fernhill,
  type Person,
} from './fernhill';

type Subject = Awaited<ReturnType<typeof ask>>;

const url = '/api/app/approval-delegations';
/** Monday to Friday, as [from, to). */
const thisWeek = { from: '2026-10-19', to: '2026-10-24' };

describe('approval delegations', () => {
  let t: TestApp;
  let f: Fernhill;
  let dele: Person;

  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(() => t.stop());
  beforeEach(async () => {
    await t.reset();
    jest.spyOn(t.app.get(Clock), 'now').mockReturnValue(new Date('2026-10-19T10:00:00Z'));
    f = await fernhill(t);
    dele = await f.person('Dele', f.owen);
  });
  afterEach(() => jest.restoreAllMocks());

  const name = ({ user }: Person) => ({ id: user.id, name: user.displayName });
  const give = (from: Person, to: Person, body: object = {}) =>
    from.client.post(url).send({ employeeId: to.employee.id, ...thisWeek, ...body });
  /** Past the checks of the API, for days that are over. */
  const row = (from: Person, to: Person, first: string, end: string) =>
    t.prisma.approvalDelegation.create({
      data: {
        companyId: f.companyId,
        delegatorId: from.user.id,
        delegateId: to.user.id,
        effectiveFrom: toDate(first),
        effectiveTo: toDate(end),
      },
    });
  /** Time off for Petra, which Hana decides. */
  const leave = async (subjectType: ApprovalSubjectType = 'leave_request') => {
    await ask(t, f.petra, f.petra, { subjectType });
    return stepFor(f.hana);
  };
  const isWaitingFor = async (person: Person, { subjectType, subjectId }: Subject) =>
    t.app.get(ApprovalsService).isWaitingFor(await actorOf(t, person), subjectType, subjectId);
  const chain = (...kinds: string[]) =>
    t.prisma.approvalPolicy.create({
      data: {
        companyId: f.companyId,
        subjectType: 'compensation_change',
        active: true,
        steps: kinds.map((kind) => ({ kind })),
      },
    });

  describe('while they last', () => {
    it('let the delegate decide, and record both people', async () => {
      await give(f.hana, dele).expect(201);
      const step = await leave();
      const [waiting] = (await boxOf(dele, 'waiting')).items;
      expect(waiting).toMatchObject({ stepId: step, onBehalfOf: name(f.hana) });
      await decide(dele, step, { decision: 'approve', comment: 'Luis covers' }).expect(204);

      expect(await t.prisma.approvalStep.findUniqueOrThrow({ where: { id: step } })).toMatchObject({
        status: 'approved',
        assigneeId: f.hana.user.id,
        decidedBy: dele.user.id,
      });
      const both = { assignee: name(f.hana), decidedBy: name(dele) };
      // Hana can catch up on what was decided for her, but Dele's words were not for her.
      for (const [person, box, comment] of [
        [f.petra, 'sent', 'Luis covers'],
        [f.hana, 'done', undefined],
        [dele, 'done', 'Luis covers'],
      ] as const) {
        const { items } = await boxOf(person, box);
        expect(items).toMatchObject([{ steps: [both] }]);
        expect(items[0]!.steps[0]!.comment).toBe(comment);
      }
    });

    it('let another payroll admin decide on a payroll run', async () => {
      const yusuf = await f.person('Yusuf', f.marta, { roles: ['payroll_admin'] });
      await ask(t, yusuf, undefined, { subjectType: 'payroll_run' });
      const step = await stepFor(f.greta);
      const zoe = await f.person('Zoe', f.marta, { roles: ['payroll_admin'] });
      await give(f.greta, zoe).expect(201);
      expect((await boxOf(zoe, 'waiting')).items).toMatchObject([
        { stepId: step, onBehalfOf: name(f.greta) },
      ]);
      await decide(zoe, step).expect(204);
      expect(await t.prisma.approvalStep.findUniqueOrThrow({ where: { id: step } })).toMatchObject({
        status: 'approved',
        assigneeId: f.greta.user.id,
        decidedBy: zoe.user.id,
      });
    });

    it('leave the assignee free to decide', async () => {
      await give(f.hana, dele).expect(201);
      const step = await leave();
      await decide(f.hana, step).expect(204);
      expect((await boxOf(dele, 'waiting')).items).toEqual([]);
      expect((await boxOf(f.hana, 'done')).items).toMatchObject([
        { onBehalfOf: null, steps: [{ assignee: name(f.hana), decidedBy: name(f.hana) }] },
      ]);
    });

    it('cover one kind of request when they say so', async () => {
      await give(f.hana, dele, { subjectType: 'timesheet' }).expect(201);
      const step = await leave();
      expect((await boxOf(dele, 'waiting')).items).toEqual([]);
      await decide(dele, step).expect(403);
      await decide(f.hana, step).expect(204);
      await decide(dele, await leave('timesheet')).expect(204);
    });

    it('open the subject to the delegate for as long as it waits', async () => {
      await give(f.sol, dele).expect(201);
      const change = await ask(t, f.hana, f.petra, { subjectType: 'compensation_change' });
      expect(await isWaitingFor(dele, change)).toBe(true);
      await decide(dele, await stepFor(dele)).expect(204);
      expect(await isWaitingFor(dele, change)).toBe(false);
    });
  });

  describe('do not help', () => {
    it.each([
      ['on the day they end', '2026-10-12', '2026-10-19'],
      ['before they start', '2026-10-20', '2026-10-24'],
    ])('%s', async (_, first, end) => {
      await row(f.hana, dele, first, end);
      const step = await leave();
      expect((await boxOf(dele, 'waiting')).items).toEqual([]);
      await decide(dele, step).expect(403);
    });

    it('once they are revoked', async () => {
      const { body } = await give(f.hana, dele).expect(201);
      const step = await leave();
      await f.hana.client.delete(`${url}/${body.id}`).expect(204);
      await decide(dele, step).expect(403);
    });

    it('anyone else', async () => {
      await give(f.hana, dele).expect(201);
      const step = await leave();
      for (const person of [f.petra, f.owen, f.greta, f.ines]) {
        await decide(person, step).expect(403);
      }
    });

    it('a delegate of the delegate', async () => {
      const luis = await f.person('Luis', f.owen);
      await give(f.hana, dele).expect(201);
      await give(dele, luis).expect(201);
      const step = await leave();
      expect((await boxOf(luis, 'waiting')).items).toEqual([]);
      await decide(luis, step).expect(403);
    });

    it('after either of the two has left', async () => {
      const step = await leave();
      for (const leaver of [f.hana, dele]) {
        const { id } = await row(f.hana, dele, thisWeek.from, thisWeek.to);
        const where = { id: leaver.employee.id };
        await t.prisma.employee.update({ where, data: { endDate: toDate('2026-10-19') } });
        expect((await boxOf(dele, 'waiting')).items).toEqual([]);
        await decide(dele, step).expect(403);
        await t.prisma.employee.update({ where, data: { endDate: null } });
        await t.prisma.approvalDelegation.delete({ where: { id } });
      }
    });

    it('someone without the role that a payroll run needs', async () => {
      const yusuf = await f.person('Yusuf', f.marta, { roles: ['payroll_admin'] });
      await ask(t, yusuf, undefined, { subjectType: 'payroll_run' });
      const step = await stepFor(f.greta);
      await give(f.greta, dele).expect(201);
      expect((await boxOf(dele, 'waiting')).items).toEqual([]);
      await decide(dele, step).expect(403);
    });
  });

  describe('do not let anyone decide on their own request', () => {
    /** The assignee chose them, and still has to do it. */
    const refuses = async (standIn: Person, assignee: Person, subject: Subject) => {
      await give(assignee, standIn).expect(201);
      const step = await stepFor(assignee);
      expect((await boxOf(standIn, 'waiting')).items).toEqual([]);
      expect(await isWaitingFor(standIn, subject)).toBe(false);
      const res = await decide(standIn, step).expect(403);
      expect(res.body.code).toBe('own_request');
      expect(await isWaitingFor(assignee, subject)).toBe(true);
      await decide(assignee, step).expect(204);
    };

    it('when they sent it', async () => {
      const change = await ask(t, f.hana, f.petra, { subjectType: 'compensation_change' });
      await refuses(f.hana, f.sol, change);
    });

    it('when it is about them', async () => {
      const change = await ask(t, f.hana, f.petra, { subjectType: 'compensation_change' });
      await refuses(f.petra, f.sol, change);
    });

    it('when they sent the payroll run', async () => {
      const yusuf = await f.person('Yusuf', f.marta, { roles: ['payroll_admin'] });
      const run = await ask(t, yusuf, undefined, { subjectType: 'payroll_run' });
      await refuses(yusuf, f.greta, run);
    });

    it('and still show them what others sent', async () => {
      await give(f.hana, f.petra).expect(201);
      const luis = await f.person('Luis', f.hana);
      await leave();
      await ask(t, luis, luis);
      // About nobody, which must not look like a request about someone unknown.
      await ask(t, luis, undefined, { subjectType: 'timesheet' });
      const { items } = await boxOf(f.petra, 'waiting');
      expect(items.map(({ requestedBy }) => requestedBy)).toEqual([name(luis), name(luis)]);
    });
  });

  describe('keep two steps with two people', () => {
    it('when the second approver chose the first one', async () => {
      await chain('line_manager', 'managers_manager');
      const change = await ask(t, f.hana, f.petra, { subjectType: 'compensation_change' });
      await decide(f.owen, await stepFor(f.owen)).expect(204);
      await give(f.marta, f.owen).expect(201);
      expect((await boxOf(f.owen, 'waiting')).items).toEqual([]);
      expect(await isWaitingFor(f.owen, change)).toBe(false);
      const res = await decide(f.owen, await stepFor(f.marta)).expect(403);
      expect(res.body.code).toBe('already_approved');
      await decide(f.marta, await stepFor(f.marta)).expect(204);
    });

    it('when both approvers chose the same one', async () => {
      const change = await ask(t, f.hana, f.petra, { subjectType: 'compensation_change' });
      await give(f.sol, dele).expect(201);
      await give(f.greta, dele).expect(201);
      await decide(dele, await stepFor(dele)).expect(204);
      expect((await boxOf(dele, 'waiting')).items).toEqual([]);
      expect(await isWaitingFor(dele, change)).toBe(false);
      await decide(f.greta, await stepFor(f.greta)).expect(204);
    });

    it('when the delegate would be asked next', async () => {
      await chain('line_manager', 'managers_manager');
      await give(f.owen, f.marta).expect(201);
      await ask(t, f.hana, f.petra, { subjectType: 'compensation_change' });
      await decide(f.marta, await stepFor(f.marta)).expect(204);
      expect((await boxOf(f.marta, 'waiting')).items).toEqual([]);
      await stepFor(f.ines);
    });
  });

  describe('are given', () => {
    it('to a colleague, and both can see it', async () => {
      const res = await give(f.hana, dele, { subjectType: 'leave_request' }).expect(201);
      const delegation = {
        id: expect.any(String),
        delegator: name(f.hana),
        delegate: name(dele),
        ...thisWeek,
        subjectType: 'leave_request',
      };
      expect(res.body).toEqual(delegation);
      await row(f.hana, dele, '2026-10-12', '2026-10-19');
      for (const person of [f.hana, dele]) {
        expect((await person.client.get(url).expect(200)).body).toEqual({ items: [delegation] });
      }
      expect((await f.ines.client.get(url).expect(200)).body).toEqual({ items: [] });
    });

    it('until the person who gave them takes them back', async () => {
      const { body } = await give(f.hana, dele).expect(201);
      for (const person of [dele, f.ines, (await fernhill(t)).hana]) {
        await person.client.delete(`${url}/${body.id}`).expect(404);
      }
      await t.http().delete(`${url}/${body.id}`).expect(401);
      await f.hana.client.delete(`${url}/${body.id}`).expect(204);
      await f.hana.client.delete(`${url}/${body.id}`).expect(204);
      expect((await dele.client.get(url)).body).toEqual({ items: [] });

      const details = { delegateId: dele.user.id, ...thisWeek, subjectType: null };
      const entry = { actorId: f.hana.user.id, targetId: body.id };
      expect(await t.prisma.auditEntry.findMany({ orderBy: { id: 'asc' } })).toMatchObject([
        {
          ...entry,
          action: 'approval_delegation.created',
          details,
        },
        { ...entry, action: 'approval_delegation.revoked', details },
      ]);
    });

    it('only to someone else who can sign in here', async () => {
      const left = await f.person('Lena', f.owen, { endDate: '2026-10-01' });
      const elsewhere = (await fernhill(t)).owen;
      const noAccount = await t.make.employee(f.companyId);
      for (const { employee } of [left, elsewhere, { employee: noAccount }]) {
        await give(f.hana, dele, { employeeId: employee.id }).expect(404);
      }
      const res = await give(f.hana, f.hana).expect(422);
      expect(res.body).toMatchObject({ code: 'delegate_is_you', errors: [{ path: 'employeeId' }] });
      await t.http().post(url).send({}).expect(401);
      expect(await t.prisma.approvalDelegation.count()).toBe(0);
    });

    it('from today on, and for at least a day', async () => {
      const past = await give(f.hana, dele, { from: '2026-10-18' }).expect(422);
      expect(past.body).toMatchObject({ code: 'delegation_in_past', errors: [{ path: 'from' }] });
      await give(f.hana, dele, { to: thisWeek.from }).expect(422);
    });
  });
});
