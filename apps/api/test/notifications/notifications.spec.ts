import { toDate } from '@crewledger/dates';
import { startApp, type TestApp } from '../app';
import { ask, fernhill, type Fernhill, type Person } from '../approvals/fernhill';
import { deliver, flushWithEmails, read, titlesOf, url } from './helpers';

const preferences = '/api/app/notification-preferences';

describe('notifications', () => {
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
  afterEach(() => jest.restoreAllMocks());

  /** Petra asks for something, and Hana hears about it. */
  const petraAsks = async (summary = 'Something to decide') => {
    await ask(t, f.petra, f.petra, { summary });
    await t.flushOutbox();
    return (await read(f.hana)).items[0]!.id;
  };

  describe('in the app', () => {
    it('are marked as read one by one, and keep the first moment', async () => {
      const first = await petraAsks('First');
      await petraAsks('Second');
      await f.hana.client.post(`${url}/${first}/read`).expect(204);
      const { items, unread } = await read(f.hana);
      expect(unread).toBe(1);
      expect(items.map(({ readAt }) => readAt === null)).toEqual([true, false]);
      await f.hana.client.post(`${url}/${first}/read`).expect(204);
      expect((await read(f.hana)).items[1]!.readAt).toBe(items[1]!.readAt);
    });

    it('are marked as read together, up to what the person has seen', async () => {
      await petraAsks('First');
      const upTo = await petraAsks('Second');
      await petraAsks('Came in later');
      await f.hana.client.post(`${url}/read`).send({ upTo }).expect(204);
      const { items, unread } = await read(f.hana);
      expect(unread).toBe(1);
      expect(items.filter(({ readAt }) => readAt === null)).toMatchObject([
        { title: 'To decide: Came in later' },
      ]);
    });

    it('come in pages, and the number counts all of them', async () => {
      for (const summary of ['A', 'B', 'C']) await petraAsks(summary);
      const first = await read(f.hana, '?limit=2');
      expect(first.items.map(({ title }) => title)).toEqual(['To decide: C', 'To decide: B']);
      expect(first.unread).toBe(3);
      const second = await read(f.hana, `?limit=2&cursor=${first.nextCursor}`);
      expect(second.items.map(({ title }) => title)).toEqual(['To decide: A']);
      expect(second.nextCursor).toBeNull();
    });

    it('belong to one person', async () => {
      const id = await petraAsks();
      const other = await fernhill(t);
      for (const { client } of [f.petra, f.ines, other.hana]) {
        await client.post(`${url}/${id}/read`).expect(404);
        await client.post(`${url}/read`).send({ upTo: id }).expect(204);
        const { items, unread } = await read({ client });
        expect([items, unread]).toEqual([[], 0]);
      }
      expect((await read(f.hana)).unread).toBe(1);
      await t.http().get(url).expect(401);
      await t.http().post(`${url}/${id}/read`).expect(401);
      await t.http().post(`${url}/read`).send({ upTo: id }).expect(401);
      await t.http().get(preferences).expect(401);
    });

    it('are closed to someone who has left', async () => {
      const id = await petraAsks('Time off for Petra');
      await t.prisma.employee.update({
        where: { id: f.hana.employee.id },
        data: { endDate: toDate('2025-03-01') },
      });
      expect(await read(f.hana)).toEqual({ items: [], nextCursor: null, unread: 0 });
      await f.hana.client.post(`${url}/${id}/read`).expect(404);
      await f.hana.client.post(`${url}/read`).send({ upTo: id }).expect(204);
      const row = await t.prisma.notification.findUniqueOrThrow({ where: { id } });
      expect(row.readAt).toBeNull();
    });
  });

  describe('by email', () => {
    it('say the same as in the app, with a link to it', async () => {
      const id = await petraAsks('Time off for Petra, 2026-11-23 to 2026-11-24');
      await t.flushOutbox();
      const { name } = await t.prisma.company.findUniqueOrThrow({ where: { id: f.companyId } });
      const title = 'To decide: Time off for Petra, 2026-11-23 to 2026-11-24';
      expect(t.emails).toEqual([
        {
          id,
          to: f.hana.user.email,
          subject: title,
          text: [
            title,
            'http://localhost:5180/approvals',
            `You get this because you have an account at ${name} on Crewledger.\n`,
          ].join('\n\n'),
        },
      ]);
      expect((await read(f.hana)).items).toMatchObject([{ id, title }]);
    });

    it('are sent once, also when the worker does it again', async () => {
      await petraAsks();
      await t.flushOutbox();
      await deliver(t, 'emails', 'notification.created');
      expect(t.emails).toHaveLength(1);
    });

    it('are sent later when the mail server does not answer, and do not hold up the app', async () => {
      await petraAsks();
      const push = jest.spyOn(t.emails, 'push').mockImplementationOnce(() => {
        throw new Error('nobody answers');
      });
      await expect(deliver(t, 'emails', 'notification.created')).rejects.toThrow('nobody answers');
      push.mockRestore();
      expect((await read(f.hana)).unread).toBe(1);
      const [waiting] = await t.prisma.notification.findMany();
      expect(waiting!.emailedAt).toBeNull();

      await deliver(t, 'emails', 'notification.created');
      expect(t.emails).toHaveLength(1);
      const [sent] = await t.prisma.notification.findMany();
      expect(sent!.emailedAt).not.toBeNull();
    });

    it('do not go to someone who has left in the meantime, or whose company is suspended', async () => {
      await petraAsks();
      const where = { id: f.hana.employee.id };
      await t.prisma.employee.update({ where, data: { endDate: toDate('2025-03-01') } });
      await deliver(t, 'emails', 'notification.created');
      await t.prisma.employee.update({ where, data: { endDate: null } });
      await t.prisma.company.update({ where: { id: f.companyId }, data: { status: 'suspended' } });
      await deliver(t, 'emails', 'notification.created');
      expect(t.emails).toEqual([]);
    });

    it('have nothing in the outbox but an ID', async () => {
      const id = await petraAsks('Time off for Petra');
      const events = await t.prisma.outboxEvent.findMany({
        where: { type: 'notification.created' },
      });
      expect(events.map(({ payload }) => payload)).toEqual([{ notificationId: id }]);
    });
  });

  describe('go the way someone chose', () => {
    const choose = ({ client }: Person, kind: string, inApp: boolean, byEmail: boolean) =>
      client.put(`${preferences}/${kind}`).send({ inApp, byEmail });
    const about = 'approval_requested';

    it('which is both ways for everything at first', async () => {
      const { body } = await f.hana.client.get(preferences).expect(200);
      const both = { inApp: true, byEmail: true, alwaysInApp: false, alwaysByEmail: false };
      expect(body.items).toEqual([
        { kind: 'approval_requested', ...both },
        { kind: 'approval_completed', ...both },
        { kind: 'employee_hired', ...both },
        { kind: 'payroll_run_finalised', ...both },
        { kind: 'role_granted', ...both, alwaysInApp: true },
        { kind: 'bank_account_changed', ...both, alwaysInApp: true, alwaysByEmail: true },
      ]);
    });

    it('only in the app', async () => {
      const { body } = await choose(f.hana, about, true, false).expect(200);
      expect(body).toMatchObject({ kind: about, inApp: true, byEmail: false });
      await petraAsks('Without an email');
      await flushWithEmails(t);
      expect(await titlesOf(f.hana)).toEqual(['To decide: Without an email']);
      expect(t.emails).toEqual([]);
    });

    it('only by email', async () => {
      await choose(f.hana, about, false, true).expect(200);
      await ask(t, f.petra, f.petra);
      await flushWithEmails(t);
      expect(await read(f.hana)).toEqual({ items: [], nextCursor: null, unread: 0 });
      expect(t.emails).toHaveLength(1);
    });

    it('not at all, and then nothing is kept', async () => {
      await choose(f.hana, about, true, false).expect(200);
      await choose(f.hana, about, false, false).expect(200);
      await ask(t, f.petra, f.petra);
      await flushWithEmails(t);
      expect(await t.prisma.notification.count()).toBe(0);
      expect(t.emails).toEqual([]);
    });

    it('for that kind and that person only', async () => {
      await choose(f.hana, 'approval_completed', false, false).expect(200);
      await choose(f.owen, about, false, false).expect(200);
      await petraAsks();
      expect((await read(f.hana)).unread).toBe(1);
      const { body } = await f.petra.client.get(preferences).expect(200);
      expect(body.items.every((item: { inApp: boolean }) => item.inApp)).toBe(true);
    });

    it('except that nobody can switch off hearing who got to see pay', async () => {
      const res = await choose(f.greta, 'role_granted', false, true).expect(422);
      expect(res.body).toMatchObject({ code: 'always_on', errors: [{ path: 'inApp' }] });
      await choose(f.greta, 'role_granted', true, false).expect(200);
      const where = { userId_kind: { userId: f.greta.user.id, kind: 'role_granted' } } as const;
      await expect(
        t.prisma.notificationPreference.update({ where, data: { inApp: false } }),
      ).rejects.toThrow('notification_preferences_role_granted');
    });

    it('except that nobody can switch off hearing about their own bank account', async () => {
      const kind = 'bank_account_changed';
      for (const [inApp, byEmail, paths] of [
        [false, true, ['inApp']],
        [true, false, ['byEmail']],
        [false, false, ['inApp', 'byEmail']],
      ] as const) {
        const res = await choose(f.petra, kind, inApp, byEmail).expect(422);
        expect(res.body.code).toBe('always_on');
        expect(res.body.errors.map(({ path }: { path: string }) => path)).toEqual(paths);
        const data = {
          companyId: f.companyId,
          userId: f.petra.user.id,
          kind,
          inApp,
          byEmail,
        } as const;
        await expect(t.prisma.notificationPreference.create({ data })).rejects.toThrow(
          'notification_preferences_bank_account_changed',
        );
      }
      await choose(f.petra, kind, true, true).expect(200);
    });

    it('and has to be complete', async () => {
      await choose(f.hana, 'horoscope', true, true).expect(422);
      await f.hana.client.put(`${preferences}/${about}`).send({ inApp: true }).expect(422);
      await f.hana.client.post(`${url}/read`).send({}).expect(422);
    });
  });
});
