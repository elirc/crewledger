import type { TimesheetList } from '@crewledger/contracts';
import { addDays } from '@crewledger/dates';
import type { Prisma } from '@crewledger/db';
import { startApp, type TestApp } from '../app';
import { boxOf, decide, fernhill, stepFor, type Fernhill } from '../approvals/fernhill';
import { overtakenBy } from '../overtaken';
import {
  answer,
  approved,
  at,
  put,
  recall,
  save,
  send,
  submit,
  urlOf,
  weekOf,
  work,
} from './helpers';

// Friday. The week began on Monday the 26th.
const FRIDAY = '2026-10-30T15:00:00Z';
const SUNDAY = '2026-11-01T15:00:00Z';
const MON = '2026-10-26';
const TUE = '2026-10-27';
const FRI = '2026-10-30';

describe('timesheets', () => {
  let t: TestApp;
  let f: Fernhill;

  beforeAll(async () => {
    t = await startApp();
    await t.app.listen(0);
  });
  afterAll(() => t.stop());
  beforeEach(async () => {
    await t.reset();
    f = await fernhill(t);
    at(t, FRIDAY);
  });
  afterEach(() => jest.restoreAllMocks());

  const approvedEvents = () =>
    t.prisma.outboxEvent.findMany({ where: { type: 'timesheet.approved' } });

  describe('filling in a week', () => {
    it('starts with an empty draft, and looking at it does not make one', async () => {
      const week = await weekOf(f.petra, '2026-10-28');
      expect(week).toEqual({
        id: null,
        version: 0,
        employee: { id: f.petra.employee.id, name: expect.stringMatching(/^Petra /) },
        from: MON,
        to: '2026-11-02',
        status: 'draft',
        totalMinutes: 0,
        submittedAt: null,
        entries: [],
        restDays: ['2026-10-31', '2026-11-01'],
      });
      expect(await t.prisma.timesheet.count()).toBe(0);
    });

    it('keeps what was saved last, in the order of the days', async () => {
      at(t, '2026-10-31T15:00:00Z');
      await save(f.petra, FRI, [work(FRI, 60), work(MON, 60)]);
      const entries = [
        work(MON, 300, { note: 'Stocktaking' }),
        work(MON, 180),
        work(TUE, 455),
        work('2026-10-31', 120, { kind: 'rest_day' }),
      ];
      const saved = await save(f.petra, MON, [entries[3]!, entries[0]!, entries[2]!, entries[1]!]);
      expect(saved).toMatchObject({ from: MON, status: 'draft', totalMinutes: 1_055, entries });
      expect(await weekOf(f.petra, '2026-11-01')).toEqual(saved);
      expect(await t.prisma.timesheet.count()).toBe(1);
      expect((await save(f.petra, MON, [])).entries).toEqual([]);
    });

    it('does not let an old screen wipe out newer time', async () => {
      const onTheComputer = await save(f.petra, MON, [work(MON)]);
      const onThePhone = await save(f.petra, MON, [work(MON), work(TUE)]);
      expect(onThePhone.version).toBeGreaterThan(onTheComputer.version);

      const { version } = onTheComputer;
      const res = await f.petra.client
        .put(urlOf(f.petra, MON))
        .send({ version, entries: [work(MON), work(FRI)] })
        .expect(409);
      expect(res.body.detail).toMatch(/^This week was changed somewhere else/);
      expect(await weekOf(f.petra, MON)).toEqual(onThePhone);
    });

    it('keeps one of two changes that are sent at once, and refuses the other', async () => {
      const { version } = await save(f.petra, MON, [work(MON)]);
      const answers = await Promise.all(
        [60, 90].map((minutes) =>
          f.petra.client.put(urlOf(f.petra, MON)).send({ version, entries: [work(MON, minutes)] }),
        ),
      );
      expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
      const kept = answers.find(({ status }) => status === 200)!.body;
      expect((await weekOf(f.petra, MON)).totalMinutes).toBe(kept.totalMinutes);
    });

    it('takes 24 hours a day at most, and nothing it cannot read', async () => {
      await save(f.petra, MON, [work(MON, 1_000), work(MON, 440)]);
      const tooMuch = [work(MON, 1_000), work(MON, 441)];
      const res = await put(f.petra, MON, tooMuch);
      expect(res.status).toBe(400);
      expect(res.body.detail).toBe('2026-10-26 has more than 24 hours');

      const { version } = await weekOf(f.petra, MON);
      for (const body of [
        { version },
        { entries: [] },
        { version, entries: [work(MON, 0)] },
        { version, entries: [], status: 'approved' },
      ]) {
        await f.petra.client.put(urlOf(f.petra, MON)).send(body).expect(400);
      }
      await f.petra.client.get(urlOf(f.petra, '2026-02-30')).expect(400);
      expect((await weekOf(f.petra, MON)).totalMinutes).toBe(1_440);
    });

    it('takes today and no later day, by the calendar of the company', async () => {
      await t.prisma.company.update({
        where: { id: f.companyId },
        data: { timeZone: 'America/Chicago' },
      });
      const enter = (day: string) => put(f.petra, day, [work(day)]);
      // Four in the morning in London, and still Friday evening in Chicago.
      at(t, '2026-10-31T04:00:00Z');
      expect((await enter(FRI)).status).toBe(200);
      const early = await enter('2026-10-31');
      expect(early.status).toBe(400);
      expect(early.body.detail).toBe('2026-10-31 is still to come');
      expect((await enter('2026-11-02')).status).toBe(400);

      at(t, '2026-10-31T05:00:00Z');
      expect((await enter('2026-10-31')).status).toBe(200);
      expect(await t.prisma.timesheet.count()).toBe(1);
    });

    it('takes only days in the week and in the employment', async () => {
      const nia = await f.person('Nia', f.hana);
      await t.prisma.employee.update({
        where: { id: nia.employee.id },
        data: { startDate: new Date(TUE) },
      });
      const enter = (day: string, entryDay = day) => put(nia, day, [work(entryDay)]);

      expect((await enter(TUE)).status).toBe(200);
      const early = await enter(MON);
      expect(early.status).toBe(400);
      expect(early.body.detail).toBe('You are not employed on 2026-10-26');
      expect((await enter(TUE, '2026-10-25')).status).toBe(400);
      // The week before she started.
      expect((await enter('2026-10-22')).status).toBe(400);
      expect(await t.prisma.timesheet.count()).toBe(1);
    });

    it('works when two requests open the same week at once', async () => {
      const week = { weekStart: new Date(MON), weekEnd: new Date('2026-11-02') };
      const res = await overtakenBy(
        t.prisma,
        (tx) =>
          tx.timesheet.create({
            data: { companyId: f.companyId, employeeId: f.petra.employee.id, ...week },
          }),
        () => f.petra.client.put(urlOf(f.petra, TUE)).send({ version: 0, entries: [work(TUE)] }),
      );
      expect(res.status).toBe(200);
      expect(await t.prisma.timesheet.count()).toBe(1);
    });
  });

  describe('approval', () => {
    beforeEach(async () => {
      at(t, SUNDAY);
      await save(f.petra, MON, [work(MON), work(TUE)]);
    });

    it('goes to the manager, and the week is closed until then', async () => {
      const sent = await submit(f.petra, MON);
      expect(sent).toMatchObject({
        status: 'submitted',
        submittedAt: new Date(SUNDAY).toISOString(),
      });
      const { items } = await boxOf(f.hana, 'waiting');
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({
        subjectType: 'timesheet',
        subjectId: sent.id,
        summary: `Timesheet of ${sent.employee.name}, 2026-10-26 to 2026-11-01`,
        link: `/timesheets/${f.petra.employee.id}/2026-10-26`,
      });

      expect((await put(f.petra, MON, [])).status).toBe(409);
      expect((await send(f.petra, MON)).status).toBe(409);
      expect(await weekOf(f.petra, MON)).toEqual(sent);
    });

    it('waits for the last day, because nobody can add to an approved week', async () => {
      at(t, FRIDAY);
      const early = await send(f.petra, MON);
      expect(early.status).toBe(400);
      expect(early.body.detail).toBe('You can submit this week on 2026-11-01, its last day');
      expect(await t.prisma.approvalRequest.count()).toBe(0);

      at(t, '2026-10-31T15:00:00Z');
      await save(f.petra, MON, [work(MON), work(TUE), work('2026-10-31')]);
      expect((await send(f.petra, MON)).status).toBe(400);
      at(t, SUNDAY);
      await submit(f.petra, MON);
      await answer(t, f.hana, 'approve');
      expect(await weekOf(f.petra, MON)).toMatchObject({ status: 'approved', totalMinutes: 1_440 });
    });

    it('can start before that when someone leaves, because afterwards they cannot', async () => {
      const lastDay = (day: string) =>
        t.prisma.employee.update({
          where: { id: f.petra.employee.id },
          data: { endDate: new Date(addDays(day, 1)) },
        });
      at(t, FRIDAY);
      // The Monday after. She still has a day in the next week to submit this one.
      await lastDay('2026-11-02');
      expect((await send(f.petra, MON)).status).toBe(400);

      // On a Saturday or a Sunday she is at home.
      for (const day of ['2026-11-01', '2026-10-31']) {
        await lastDay(day);
        await submit(f.petra, MON);
        await recall(f.petra, MON);
      }
    });

    it('is about what the person has seen', async () => {
      const { version } = await weekOf(f.petra, MON);
      await save(f.petra, MON, [work(MON)]);
      const url = `${urlOf(f.petra, MON)}/submit`;
      await f.petra.client.post(url).send({ version }).expect(409);
      await f.petra.client.post(url).expect(400);
      expect((await weekOf(f.petra, MON)).status).toBe('draft');
    });

    it('makes the week final, and says so once', async () => {
      const { id } = await submit(f.petra, MON);
      await answer(t, f.hana, 'approve');
      expect(await weekOf(f.petra, MON)).toMatchObject({ status: 'approved', totalMinutes: 960 });

      // Events can come twice.
      await t.prisma.outboxEvent.updateMany({
        where: { type: 'approval.completed' },
        data: { publishedAt: null },
      });
      await t.flushOutbox();
      const events = await approvedEvents();
      expect(events.map(({ companyId, payload }) => ({ companyId, payload }))).toEqual([
        {
          companyId: f.companyId,
          payload: {
            timesheetId: id,
            employeeId: f.petra.employee.id,
            from: MON,
            to: '2026-11-02',
          },
        },
      ]);

      expect((await put(f.petra, MON, [])).status).toBe(409);
      await f.petra.client.post(`${urlOf(f.petra, MON)}/recall`).expect(409);
      expect((await send(f.petra, MON)).status).toBe(409);
      expect(await weekOf(f.petra, MON)).toMatchObject({ status: 'approved', totalMinutes: 960 });
    });

    it('can be sent again after a rejection, and the old answer does not count any more', async () => {
      await submit(f.petra, MON);
      await answer(t, f.hana, 'reject');
      expect((await weekOf(f.petra, MON)).status).toBe('rejected');
      expect((await put(f.petra, MON, [])).status).toBe(409);

      expect(await recall(f.petra, MON)).toMatchObject({ status: 'draft', submittedAt: null });
      await save(f.petra, MON, [work(MON), work(TUE, 540)]);
      await submit(f.petra, MON);
      await t.prisma.outboxEvent.updateMany({ data: { publishedAt: null } });
      await t.flushOutbox();
      expect((await weekOf(f.petra, MON)).status).toBe('submitted');

      await answer(t, f.hana, 'approve');
      expect(await weekOf(f.petra, MON)).toMatchObject({ status: 'approved', totalMinutes: 1_020 });
      expect(await approvedEvents()).toHaveLength(1);
    });

    it('is taken back with a recall', async () => {
      await submit(f.petra, MON);
      const step = await stepFor(f.hana);
      await recall(f.petra, MON);
      expect((await boxOf(f.hana, 'waiting')).items).toEqual([]);
      await decide(f.hana, step).expect(409);
      expect((await save(f.petra, MON, [work(MON)])).status).toBe('draft');
      await f.petra.client.post(`${urlOf(f.petra, MON)}/recall`).expect(409);
    });

    it('wins from a recall that comes a moment later', async () => {
      await submit(f.petra, MON);
      await decide(f.hana, await stepFor(f.hana)).expect(204);
      // The time module has not heard of it yet.
      const res = await f.petra.client.post(`${urlOf(f.petra, MON)}/recall`).expect(409);
      expect(res.body.code).toBe('approval_completed');
      await t.flushOutbox();
      expect((await weekOf(f.petra, MON)).status).toBe('approved');
    });

    it('keeps out a change that was on its way when the week was submitted', async () => {
      const { id, version } = await weekOf(f.petra, MON);
      const res = await overtakenBy(
        t.prisma,
        async (tx) =>
          tx.timesheet.update({ where: { id: id! }, data: await approved(tx, f.petra, id!) }),
        () =>
          f.petra.client.put(urlOf(f.petra, MON)).send({ version, entries: [work(MON, 1_440)] }),
      );
      expect(res.status).toBe(409);
      expect((await weekOf(f.petra, MON)).totalMinutes).toBe(960);
    });

    it('leaves a trace that no approved week can be without', async () => {
      const { id } = await weekOf(f.petra, MON);
      const { approvalRequestId, ...rest } = await approved(t.prisma, f.petra, id!);
      const write = (data: Prisma.TimesheetUncheckedUpdateInput) =>
        t.prisma.timesheet.update({ where: { id: id! }, data });
      const incomplete: Prisma.TimesheetUncheckedUpdateInput[] = [
        rest,
        { ...rest, approvalRequestId, decidedAt: null },
        { ...rest, approvalRequestId, submittedAt: null },
        { status: 'submitted', submittedAt: new Date() },
        // Nobody has decided it yet, or it was taken back.
        { ...rest, approvalRequestId, status: 'submitted' },
        { ...rest, approvalRequestId, status: 'draft' },
      ];
      for (const data of incomplete) {
        await expect(write(data)).rejects.toThrow('timesheets_state');
      }
      await write({ ...rest, approvalRequestId });
    });

    it('needs something to approve', async () => {
      expect((await send(f.petra, '2026-10-19')).status).toBe(400);
      await f.petra.client.post(`${urlOf(f.petra, '2026-10-19')}/recall`).expect(409);
      await save(f.petra, '2026-10-19', []);
      expect((await send(f.petra, '2026-10-19')).status).toBe(400);
      expect(await t.prisma.approvalRequest.count()).toBe(0);
    });
  });

  describe('who may see and do what', () => {
    beforeEach(async () => {
      at(t, SUNDAY);
      await save(f.petra, MON, [work(MON)]);
    });

    it('is read by the managers above, HR and payroll', async () => {
      const luis = await f.person('Luis', f.hana);
      for (const { client } of [f.petra, f.hana, f.owen, f.marta, f.sol, f.greta]) {
        const res = await client.get(urlOf(f.petra, MON)).expect(200);
        expect(res.body.totalMinutes).toBe(480);
      }
      for (const { client } of [luis, f.ines]) {
        await client.get(urlOf(f.petra, MON)).expect(403);
      }
      await f.petra.client.get(urlOf(f.hana, MON)).expect(403);
      await t.http().get(urlOf(f.petra, MON)).expect(401);

      const other = await fernhill(t);
      await other.greta.client.get(urlOf(f.petra, MON)).expect(404);
    });

    it('is changed by nobody but the person', async () => {
      const other = await fernhill(t);
      const { version } = await weekOf(f.petra, MON);
      const tryAll = async ({ client }: { client: typeof f.hana.client }, status: number) => {
        await client.put(urlOf(f.petra, MON)).send({ version, entries: [] }).expect(status);
        await client
          .post(`${urlOf(f.petra, MON)}/submit`)
          .send({ version })
          .expect(status);
        await client.post(`${urlOf(f.petra, MON)}/recall`).expect(status);
      };
      for (const person of [f.hana, f.sol, f.greta, f.ines]) await tryAll(person, 403);
      await tryAll(other.greta, 404);
      expect(await weekOf(f.petra, MON)).toMatchObject({ status: 'draft', totalMinutes: 480 });
    });

    it('is open to an approver from elsewhere, until they have decided', async () => {
      await save(f.marta, MON, [work(MON, 600)]);
      await f.ines.client.get(urlOf(f.marta, MON)).expect(403);
      // Marta has no manager, so it goes to the company admin.
      await submit(f.marta, MON);
      const res = await f.ines.client.get(urlOf(f.marta, MON)).expect(200);
      expect(res.body.totalMinutes).toBe(600);
      await f.ines.client.get(urlOf(f.petra, MON)).expect(403);

      await answer(t, f.ines, 'approve');
      await f.ines.client.get(urlOf(f.marta, MON)).expect(403);
    });

    it('comes in a list with the same rules, page by page', async () => {
      await save(f.petra, '2026-10-19', [work('2026-10-19', 60), work('2026-10-20', 30)]);
      await save(f.hana, MON, [work(MON, 240)]);
      await submit(f.hana, MON);
      const list = async ({ client }: { client: typeof f.hana.client }, query = '') =>
        (await client.get(`/api/app/timesheets${query}`).expect(200)).body as TimesheetList;

      const all = await list(f.owen);
      expect(all).toMatchObject({ total: 3, page: 1 });
      expect(all.data.map(({ from, totalMinutes }) => [from, totalMinutes])).toEqual([
        [MON, 240],
        [MON, 480],
        ['2026-10-19', 90],
      ]);
      const pages = [
        await list(f.owen, '?page=1&pageSize=2'),
        await list(f.owen, '?page=2&pageSize=2'),
      ];
      expect(pages.map(({ total, page, data }) => [total, page, data.length])).toEqual([
        [3, 1, 2],
        [3, 2, 1],
      ]);
      expect(pages.flatMap(({ data }) => data)).toEqual(all.data);

      expect((await list(f.owen, '?status=submitted')).data).toEqual([all.data[0]]);
      const petras = await list(f.owen, `?employeeId=${f.petra.employee.id}`);
      expect(petras.data).toEqual([all.data[1], all.data[2]]);

      expect((await list(f.petra)).total).toBe(2);
      expect((await list(f.petra, `?employeeId=${f.hana.employee.id}`)).total).toBe(0);
      expect((await list(f.ines)).data).toEqual([]);
      const other = await fernhill(t);
      expect(await list(other.greta)).toEqual({ data: [], total: 0, page: 1 });
      await f.owen.client.get('/api/app/timesheets?page=0').expect(400);
    });
  });
});
