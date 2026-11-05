import type { Absence, LeaveRequestDetails, LeaveRequestPage } from '@crewledger/contracts';
import type { Day } from '@crewledger/dates';
import { EventRegistry, type DomainEvent } from '../../src/platform/events';
import { startApp, type TestApp } from '../app';
import {
  boxOf,
  decide,
  fernhill,
  stepFor,
  type Fernhill,
  type Person,
} from '../approvals/fernhill';
import { addTypes, at, changeHours, chooseCalendar, give, ledgerOf, typeId } from './helpers';

const url = '/api/app/leave-requests';

describe('leave requests', () => {
  let t: TestApp;
  let f: Fernhill;
  let annual: string;

  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(() => t.stop());
  // Petra has ten days of eight hours, and today is a Tuesday.
  beforeEach(async () => {
    await t.reset();
    at(t, '2026-11-03T15:00:00Z');
    f = await fernhill(t);
    await addTypes(t, f.companyId);
    annual = await typeId(t, f.companyId, 'annual');
    await give(t, f.sol, f.petra, annual, 4_800);
  });
  afterEach(() => jest.restoreAllMocks());

  const ask = (person: Person, from: Day, to: Day, more: object = {}) =>
    person.client.post(url).send({ typeId: annual, from, to, ...more });
  const asked = async (person: Person, from: Day, to: Day, more: object = {}) =>
    (await ask(person, from, to, more).expect(201)).body as LeaveRequestDetails;
  const read = async (person: Person, id: string) =>
    (await person.client.get(`${url}/${id}`).expect(200)).body as LeaveRequestDetails;
  const cancel = (person: Person, id: string) => person.client.post(`${url}/${id}/cancel`);
  const settle = async (approver: Person, decision: 'approve' | 'reject' = 'approve') => {
    const body = { decision, comment: 'Seen' };
    await decide(approver, await stepFor(approver), body).expect(204);
    await t.flushOutbox();
  };
  const annualOf = async (person: Person) => {
    const { employee, client } = person;
    const res = await client.get(`/api/app/employees/${employee.id}/leave-balances`).expect(200);
    const { minutes, pendingMinutes } = res.body.items[0];
    return { minutes, pendingMinutes };
  };
  const events = async (type: string) =>
    (await t.prisma.outboxEvent.findMany({ where: { type } })).map(({ payload }) => payload);

  describe('asking', () => {
    it('costs the working time, without weekends and public holidays', async () => {
      await chooseCalendar(t, f.companyId, ['2026-11-11']);
      // Monday to Friday and the next Monday are six days, and that Wednesday is a holiday.
      const request = await asked(f.petra, '2026-11-09', '2026-11-17', { note: 'To the coast' });
      expect(request).toEqual({
        id: expect.any(String),
        employee: {
          id: f.petra.employee.id,
          name: `Petra ${f.petra.employee.lastName}`,
        },
        type: { id: annual, code: 'annual', name: 'Annual leave', paid: true },
        from: '2026-11-09',
        to: '2026-11-17',
        minutes: 2_400,
        note: 'To the coast',
        status: 'pending',
        requestedAt: '2026-11-03T15:00:00.000Z',
        canCancel: true,
      });
      expect(await annualOf(f.petra)).toEqual({ minutes: 2_400, pendingMinutes: 2_400 });
      expect(await ledgerOf(t, f.petra.employee.id)).toEqual([
        'annual adjustment 4800',
        'annual hold -2400',
      ]);
    });

    it('goes by the hours of each day', async () => {
      // Three days of eight hours and two of four.
      await changeHours(t, f.petra.employee.id, 1_200, '2026-11-12');
      expect((await asked(f.petra, '2026-11-09', '2026-11-14')).minutes).toBe(1_920);
    });

    it('tells the approver who and when, and leaves the reason on the page', async () => {
      const { id } = await asked(f.petra, '2026-11-09', '2026-11-14', { note: 'Surgery' });
      const { items } = await boxOf(f.hana, 'waiting');
      expect(items).toMatchObject([
        {
          subjectType: 'leave_request',
          subjectId: id,
          summary: `Time off for Petra ${f.petra.employee.lastName}, 2026-11-09 to 2026-11-13`,
          link: `/leave/requests/${id}`,
        },
      ]);
    });

    it('is refused for more than someone has, and nothing stays behind', async () => {
      const res = await ask(f.petra, '2026-11-09', '2026-11-24').expect(409);
      expect(res.body.code).toBe('not_enough_leave');
      expect(await t.prisma.leaveRequest.count()).toBe(0);
      expect(await t.prisma.approvalRequest.count()).toBe(0);
      expect(await annualOf(f.petra)).toEqual({ minutes: 4_800, pendingMinutes: 0 });
    });

    it('counts what somebody asked for before, also when nobody decided yet', async () => {
      await asked(f.petra, '2026-11-09', '2026-11-17');
      const res = await ask(f.petra, '2026-11-23', '2026-11-28').expect(409);
      expect(res.body.code).toBe('not_enough_leave');
      await asked(f.petra, '2026-11-23', '2026-11-27');
      expect(await annualOf(f.petra)).toEqual({ minutes: 0, pendingMinutes: 4_800 });
    });

    it('can go below zero when the policy says so', async () => {
      const sick = await typeId(t, f.companyId, 'sick');
      await asked(f.petra, '2026-11-02', '2026-11-03', { typeId: sick });
      expect(await ledgerOf(t, f.petra.employee.id)).toContain('sick hold -480');
    });

    it('is refused on days that are taken already', async () => {
      const { id } = await asked(f.petra, '2026-11-09', '2026-11-12');
      const res = await ask(f.petra, '2026-11-11', '2026-11-13').expect(409);
      expect(res.body.code).toBe('leave_overlaps');
      await asked(f.petra, '2026-11-12', '2026-11-13');
      // Somebody else is not in the way, and neither is a request that was taken back.
      await give(t, f.sol, f.hana, annual, 4_800);
      await asked(f.hana, '2026-11-09', '2026-11-12');
      await cancel(f.petra, id).expect(200);
      await asked(f.petra, '2026-11-09', '2026-11-12');
    });

    it('needs days on which someone works', async () => {
      const leaver = await f.person('Luis', f.hana, { endDate: '2026-11-12' });
      const cases: [Person, Day, Day, string][] = [
        [f.petra, '2026-11-14', '2026-11-16', 'no_working_days'],
        [leaver, '2026-11-09', '2026-11-13', 'not_employed'],
        [f.petra, '2026-11-09', '2026-11-09', 'validation_failed'],
        [f.petra, '2026-11-09', '2027-11-11', 'validation_failed'],
      ];
      for (const [person, from, to, code] of cases) {
        const res = await ask(person, from, to).expect(422);
        expect(res.body.code).toBe(code);
      }
    });

    it('waits until the holidays of the year are known', async () => {
      await chooseCalendar(t, f.companyId, ['2026-12-25']);
      await asked(f.petra, '2026-12-28', '2027-01-01');
      const res = await ask(f.petra, '2026-12-31', '2027-01-02').expect(409);
      expect(res.body.code).toBe('holidays_unknown');
    });

    it('is for people with an employee record, and for types of their company', async () => {
      const admin = await t.as(await t.make.user(f.companyId, { roles: ['company_admin'] }));
      const body = { typeId: annual, from: '2026-11-09', to: '2026-11-10' };
      await admin.post(url).send(body).expect(404);
      await t.http().post(url).send(body).expect(401);

      const other = await fernhill(t);
      await other.petra.client.post(url).send(body).expect(404);
      expect(await t.prisma.leaveRequest.count()).toBe(0);
    });
  });

  describe('the decision', () => {
    /** Hands every decision to `leave` again, as the queue does after a crash. */
    const repeat = async () => {
      const handle = t.app.get(EventRegistry).scan().consumers.get('leave')!;
      const decisions = await t.prisma.outboxEvent.findMany({
        where: { type: 'approval.completed' },
      });
      expect(decisions).toHaveLength(1);
      await handle.get('approval.completed')!(decisions[0] as unknown as DomainEvent);
    };

    it('turns the hold into leave that is used, once', async () => {
      const { id } = await asked(f.petra, '2026-11-09', '2026-11-11');
      await settle(f.hana);
      await repeat();
      expect((await read(f.petra, id)).status).toBe('approved');
      expect(await ledgerOf(t, f.petra.employee.id)).toEqual([
        'annual adjustment 4800',
        'annual hold -960',
        'annual release 960',
        'annual use -960',
      ]);
      expect(await annualOf(f.petra)).toEqual({ minutes: 3_840, pendingMinutes: 0 });
      expect(await events('leave.approved')).toEqual([
        {
          requestId: id,
          employeeId: f.petra.employee.id,
          from: '2026-11-09',
          to: '2026-11-11',
        },
      ]);
    });

    it('gives the hold back when it is no, once', async () => {
      const { id } = await asked(f.petra, '2026-11-09', '2026-11-11');
      await settle(f.hana, 'reject');
      await repeat();
      expect(await read(f.petra, id)).toMatchObject({ status: 'rejected', canCancel: false });
      expect(await ledgerOf(t, f.petra.employee.id)).toEqual([
        'annual adjustment 4800',
        'annual hold -960',
        'annual release 960',
      ]);
      expect(await events('leave.approved')).toEqual([]);
      const res = await cancel(f.petra, id).expect(409);
      expect(res.body.code).toBe('leave_was_rejected');
    });
  });

  describe('taking it back', () => {
    it('ends the approval and gives the hold back, once', async () => {
      const { id } = await asked(f.petra, '2026-11-09', '2026-11-11');
      for (let i = 0; i < 2; i += 1) {
        const res = await cancel(f.petra, id).expect(200);
        expect(res.body).toMatchObject({ status: 'cancelled', canCancel: false });
      }
      expect((await boxOf(f.hana, 'waiting')).items).toEqual([]);
      expect(await annualOf(f.petra)).toEqual({ minutes: 4_800, pendingMinutes: 0 });
      // It was never approved, so there is nobody to tell.
      expect(await events('leave.cancelled')).toEqual([]);
    });

    it('is possible for approved leave until the day it starts', async () => {
      const { id } = await asked(f.petra, '2026-11-09', '2026-11-11');
      await settle(f.hana);
      at(t, '2026-11-08T23:59:00Z');
      expect((await read(f.petra, id)).canCancel).toBe(true);

      at(t, '2026-11-09T00:00:00Z');
      expect((await read(f.petra, id)).canCancel).toBe(false);
      const late = await cancel(f.petra, id).expect(409);
      expect(late.body.code).toBe('leave_has_started');

      at(t, '2026-11-08T23:59:00Z');
      for (let i = 0; i < 2; i += 1) await cancel(f.petra, id).expect(200);
      expect(await annualOf(f.petra)).toEqual({ minutes: 4_800, pendingMinutes: 0 });
      expect(await events('leave.cancelled')).toEqual([
        {
          requestId: id,
          employeeId: f.petra.employee.id,
          from: '2026-11-09',
          to: '2026-11-11',
        },
      ]);
    });

    it('comes too late when somebody has just decided', async () => {
      const { id } = await asked(f.petra, '2026-11-09', '2026-11-11');
      await decide(f.hana, await stepFor(f.hana)).expect(204);
      const res = await cancel(f.petra, id).expect(409);
      expect(res.body.code).toBe('approval_completed');
      await t.flushOutbox();
      expect((await read(f.petra, id)).status).toBe('approved');
    });

    it('is up to the person who asked', async () => {
      const { id } = await asked(f.petra, '2026-11-09', '2026-11-11');
      for (const person of [f.hana, f.sol, f.greta, f.ines]) {
        await cancel(person, id).expect(403);
      }
      await t.http().post(`${url}/${id}/cancel`).expect(401);
      const other = await fernhill(t);
      await cancel(other.petra, id).expect(404);
      expect((await read(f.petra, id)).status).toBe('pending');
    });
  });

  describe('reading', () => {
    it('is for the person, the managers above, HR and payroll', async () => {
      const colleague = await f.person('Luis', f.hana);
      const { id } = await asked(f.petra, '2026-11-09', '2026-11-11', { note: 'Surgery' });
      for (const person of [f.petra, f.hana, f.owen, f.marta, f.sol, f.greta]) {
        expect((await read(person, id)).type.name).toBe('Annual leave');
      }
      for (const person of [colleague, f.ines]) {
        await person.client.get(`${url}/${id}`).expect(403);
      }
      await t.http().get(`${url}/${id}`).expect(401);
      const other = await fernhill(t);
      await other.greta.client.get(`${url}/${id}`).expect(404);
    });

    it('keeps the note for the person, HR and whoever has to decide', async () => {
      const { id } = await asked(f.petra, '2026-11-09', '2026-11-11', { note: 'Surgery' });
      const notes = async (...people: Person[]) => {
        const found = [];
        for (const person of people) found.push((await read(person, id)).note);
        return found;
      };
      expect(await notes(f.petra, f.sol, f.hana)).toEqual(['Surgery', 'Surgery', 'Surgery']);
      for (const person of [f.owen, f.marta, f.greta]) {
        expect(await read(person, id)).not.toHaveProperty('note');
      }
      await settle(f.hana);
      expect(await read(f.hana, id)).not.toHaveProperty('note');
      expect(await notes(f.petra, f.sol)).toEqual(['Surgery', 'Surgery']);
    });

    it('is open to someone who stands in for the approver, until it is decided', async () => {
      const deputy = await f.person('Dele', f.owen);
      await f.hana.client
        .post('/api/app/approval-delegations')
        .send({ employeeId: deputy.employee.id, from: '2026-11-03', to: '2026-11-07' })
        .expect(201);
      const { id } = await asked(f.petra, '2026-11-09', '2026-11-11', { note: 'Surgery' });
      expect((await read(deputy, id)).note).toBe('Surgery');
      await settle(deputy);
      await deputy.client.get(`${url}/${id}`).expect(403);
    });

    it('lists what is mine and what others asked for, the newest first', async () => {
      await give(t, f.sol, f.hana, annual, 4_800);
      const first = await asked(f.petra, '2026-11-09', '2026-11-10');
      const second = await asked(f.petra, '2026-11-10', '2026-11-11');
      const hers = await asked(f.hana, '2026-11-10', '2026-11-11');
      const other = await fernhill(t);
      const page = async (person: Person, query: object) => {
        const res = await person.client.get(url).query(query).expect(200);
        const { items, nextCursor } = res.body as LeaveRequestPage;
        return { ids: items.map(({ id }) => id), nextCursor };
      };

      const start = await page(f.petra, { box: 'mine', limit: 1 });
      expect(start).toEqual({ ids: [second.id], nextCursor: second.id });
      expect(await page(f.petra, { box: 'mine', limit: 1, cursor: second.id })).toEqual({
        ids: [first.id],
        nextCursor: null,
      });
      const team = async (person: Person) => (await page(person, { box: 'team' })).ids;
      expect(await team(f.petra)).toEqual([]);
      expect(await team(f.hana)).toEqual([second.id, first.id]);
      expect(await team(f.greta)).toEqual([hers.id, second.id, first.id]);
      expect(await team(f.ines)).toEqual([]);
      expect(await team(other.greta)).toEqual([]);
      await f.petra.client.get(url).query({ box: 'all' }).expect(422);
      await t.http().get(url).query({ box: 'mine' }).expect(401);
    });
  });

  describe('who is away', () => {
    const away = async (person: Person, from = '2026-11-09', to = '2026-11-14') => {
      const res = await person.client.get('/api/app/team-absences').query({ from, to }).expect(200);
      return (res.body as { items: Absence[] }).items;
    };

    it('is known to the team, and why only to those who may see it', async () => {
      const luis = await f.person('Luis', f.hana);
      const partner = await f.person('Priya', f.hana, { roles: ['hr_partner'] });
      const { note } = await asked(f.petra, '2026-11-12', '2026-11-17', { note: 'Surgery' });
      expect(await away(luis)).toEqual([]);
      await settle(f.hana);

      const petra = {
        employee: { id: f.petra.employee.id, name: `Petra ${f.petra.employee.lastName}` },
        from: '2026-11-12',
        to: '2026-11-17',
      };
      expect(await away(luis)).toEqual([petra]);
      const type = { id: annual, code: 'annual', name: 'Annual leave', paid: true };
      expect(await away(f.hana)).toEqual([{ ...petra, type }]);
      expect(await away(partner)).toEqual([{ ...petra, type, note }]);
      // It ends before the 17th and starts on the 12th.
      expect(await away(luis, '2026-11-17', '2026-11-20')).toEqual([]);
      expect(await away(luis, '2026-11-09', '2026-11-12')).toEqual([]);
      // Owen is not her manager, and nobody is in their own team.
      expect(await away(f.owen)).toEqual([]);
      expect(await away(f.petra)).toEqual([]);
    });

    it('includes the manager, without a reason', async () => {
      await give(t, f.sol, f.hana, annual, 4_800);
      await asked(f.hana, '2026-11-09', '2026-11-10', { note: 'Surgery' });
      await settle(f.owen);
      const [hana, ...others] = await away(f.petra);
      expect(others).toEqual([]);
      expect(hana!.employee.id).toBe(f.hana.employee.id);
      expect(hana).not.toHaveProperty('type');
      expect(hana).not.toHaveProperty('note');
    });

    it('needs someone who is signed in, and days that make sense', async () => {
      const query = { from: '2026-11-09', to: '2026-11-14' };
      await t.http().get('/api/app/team-absences').query(query).expect(401);
      const none = { from: '2026-11-09', to: '2026-11-09' };
      await f.petra.client.get('/api/app/team-absences').query(none).expect(422);
      const other = await fernhill(t);
      expect(await away(other.petra)).toEqual([]);
    });
  });
});
