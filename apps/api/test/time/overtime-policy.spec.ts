import type { OvertimePolicies, SaveOvertimePolicy } from '@crewledger/contracts';
import { startApp, type TestApp } from '../app';
import { fernhill, type Fernhill } from '../approvals/fernhill';
import { at, put, save, weekOf, work } from './helpers';

const url = '/api/app/overtime-policy';
const STANDARD = {
  from: null,
  weeklyThresholdMinutes: 2_400,
  dailyMinimumMinutes: 0,
  restDays: [6, 7],
};
const SAT = '2026-10-31';
const SUN = '2026-11-01';

describe('the overtime policy of a company', () => {
  let t: TestApp;
  let f: Fernhill;

  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(() => t.stop());
  beforeEach(async () => {
    await t.reset();
    f = await fernhill(t);
    // Sunday. The week began on Monday 26 October.
    at(t, '2026-11-01T15:00:00Z');
  });
  afterEach(() => jest.restoreAllMocks());

  const policy = (from: string, rest: Partial<SaveOvertimePolicy> = {}): SaveOvertimePolicy => ({
    from,
    weeklyThresholdMinutes: 2_250,
    dailyMinimumMinutes: 15,
    restDays: [7],
    ...rest,
  });
  const change = async (body: SaveOvertimePolicy) =>
    (await f.ines.client.put(url).send(body).expect(200)).body as OvertimePolicies;

  it('starts with 40 hours and a free weekend, and everyone can see it', async () => {
    for (const { client } of [f.petra, f.greta, f.ines]) {
      const res = await client.get(url).expect(200);
      expect(res.body).toEqual({ current: STANDARD, planned: [] });
    }
    await t.http().get(url).expect(401);
  });

  it('is changed by a company admin, for weeks that are still to come', async () => {
    expect(await change(policy('2026-11-02'))).toEqual({
      current: STANDARD,
      planned: [policy('2026-11-02')],
    });
    at(t, '2026-11-02T08:00:00Z');
    expect((await f.petra.client.get(url)).body).toEqual({
      current: policy('2026-11-02'),
      planned: [],
    });

    for (const day of ['2026-11-02', '2026-11-01', '2026-10-01']) {
      const res = await f.ines.client.put(url).send(policy(day)).expect(400);
      expect(res.body.detail).toMatch(/^Choose a day after today/);
    }
    expect(await t.prisma.overtimePolicy.count()).toBe(1);
  });

  it('takes the place of what was planned for later, and the audit log keeps that', async () => {
    await change(policy('2026-11-09'));
    await change(policy('2026-12-07', { restDays: [] }));
    const { planned } = await change(policy('2026-11-16', { weeklyThresholdMinutes: 2_400 }));
    expect(planned.map(({ from }) => from)).toEqual(['2026-11-09', '2026-11-16']);

    const last = await t.prisma.auditEntry.findFirstOrThrow({ orderBy: { id: 'desc' } });
    expect(last).toMatchObject({
      companyId: f.companyId,
      actorId: f.ines.user.id,
      action: 'overtime_policy.changed',
      targetId: f.companyId,
      details: {
        from: '2026-11-16',
        weeklyThresholdMinutes: 2_400,
        replaced: [policy('2026-12-07', { restDays: [] })],
      },
    });
  });

  it('is changed by nobody else, and only for their own company', async () => {
    const other = await fernhill(t);
    for (const { client } of [f.petra, f.hana, f.sol, f.greta]) {
      await client.put(url).send(policy('2026-11-09')).expect(403);
    }
    await other.ines.client.put(url).send(policy('2026-11-09')).expect(200);
    expect((await f.petra.client.get(url)).body).toEqual({ current: STANDARD, planned: [] });
  });

  it('refuses rules that make no sense', async () => {
    const { from: _from, ...withoutDay } = policy('2026-11-09');
    for (const body of [
      withoutDay,
      policy('9 November'),
      // Forty hours, by someone who did not see that it is in minutes.
      policy('2026-11-09', { weeklyThresholdMinutes: 40 }),
      policy('2026-11-09', { weeklyThresholdMinutes: 599 }),
      policy('2026-11-09', { weeklyThresholdMinutes: 10_081 }),
      policy('2026-11-09', { dailyMinimumMinutes: -1 }),
      policy('2026-11-09', { dailyMinimumMinutes: 7.5 }),
      policy('2026-11-09', { restDays: [0] }),
      policy('2026-11-09', { restDays: [6, 6] }),
    ]) {
      await f.ines.client.put(url).send(body).expect(400);
    }
    expect(await t.prisma.overtimePolicy.count()).toBe(0);
  });

  describe('decides which days are rest days', () => {
    const restDay = (day: string) => work(day, 120, { kind: 'rest_day' });

    it('so nobody gets the higher rate for a normal day', async () => {
      await save(f.petra, SAT, [restDay(SAT)]);
      const res = await put(f.petra, SAT, [restDay('2026-10-30')]);
      expect(res.status).toBe(400);
      expect(res.body.detail).toBe('2026-10-30 is not a rest day in your company');
      // Someone can have a normal shift on a Saturday.
      await save(f.petra, SAT, [work(SAT), restDay(SUN)]);
    });

    it('for the weeks that start under it', async () => {
      // From Sunday 8 November on, so the week of the 2nd keeps its free Saturday.
      await change(policy('2026-11-08'));
      at(t, '2026-11-15T15:00:00Z');
      expect((await weekOf(f.petra, '2026-11-02')).restDays).toEqual(['2026-11-07', '2026-11-08']);
      await save(f.petra, '2026-11-02', [restDay('2026-11-07'), restDay('2026-11-08')]);

      expect((await weekOf(f.petra, '2026-11-09')).restDays).toEqual(['2026-11-15']);
      expect((await put(f.petra, '2026-11-09', [restDay('2026-11-14')])).status).toBe(400);
      await save(f.petra, '2026-11-09', [work('2026-11-14'), restDay('2026-11-15')]);
    });
  });
});
