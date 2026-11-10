import type { EnrolmentWindowDetails } from '@crewledger/contracts';
import { startApp, type TestApp } from '../app';
import { fernhill, type Fernhill } from '../approvals/fernhill';
import { at } from '../leave/helpers';
import { addWindow } from './helpers';

const url = '/api/app/enrolment-windows';
const autumn = { opensOn: '2026-11-16', closesOn: '2026-11-28', startsOn: '2027-01-01' };

describe('enrolment windows', () => {
  let t: TestApp;
  let f: Fernhill;

  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(() => t.stop());
  beforeEach(async () => {
    await t.reset();
    at(t, '2026-11-10T15:00:00Z');
    f = await fernhill(t);
  });
  afterEach(() => jest.restoreAllMocks());

  const create = (body: object) => f.ines.client.post(url).send(body);
  const created = async (body: object) =>
    (await create(body).expect(201)).body as EnrolmentWindowDetails;
  const save = (id: string, body: object) => f.ines.client.put(`${url}/${id}`).send(body);

  it('are made by a company admin, and everyone can see when they are', async () => {
    const { id } = await created(autumn);
    // The day on which one closes is free for the next.
    const winter = { opensOn: '2026-11-28', closesOn: '2026-12-05', startsOn: '2027-02-01' };
    await created(winter);
    const { body } = await f.petra.client.get(url).expect(200);
    expect(body.items).toEqual([
      { id: expect.any(String), ...winter },
      { id, ...autumn },
    ]);
  });

  it('are never open at the same time', async () => {
    const { id } = await created(autumn);
    const early = { ...autumn, opensOn: '2026-11-02', closesOn: '2026-11-17' };
    const res = await create(early).expect(409);
    expect(res.body).toMatchObject({ code: 'window_overlaps', errors: [{ path: 'opensOn' }] });
    // It is not in the way of itself.
    await save(id, { ...autumn, closesOn: '2026-11-30' }).expect(200);
    await expect(
      addWindow(t, f.companyId, '2026-11-20', '2026-12-10', '2027-01-01'),
    ).rejects.toThrow();
  });

  it('close before the choices start, and not in the past', async () => {
    const cases: [object, string][] = [
      [{ closesOn: autumn.opensOn }, 'closesOn'],
      [{ startsOn: '2026-11-27' }, 'startsOn'],
      [{ opensOn: '2026-11-01', closesOn: '2026-11-09' }, 'closesOn'],
    ];
    for (const [change, path] of cases) {
      const res = await create({ ...autumn, ...change }).expect(422);
      expect(res.body.errors).toMatchObject([{ path }]);
    }
    await create({ ...autumn, startsOn: autumn.closesOn }).expect(201);
  });

  it('can change or go away until they open, and after that only close on another day', async () => {
    const { id } = await created(autumn);
    const later = { ...autumn, startsOn: '2027-02-01' };
    expect((await save(id, later).expect(200)).body).toEqual({ id, ...later });

    at(t, '2026-11-16T00:00:00Z');
    const moved = await save(id, autumn).expect(409);
    expect(moved.body).toMatchObject({
      code: 'window_has_opened',
      errors: [{ path: 'startsOn' }],
    });
    expect((await f.ines.client.delete(`${url}/${id}`).expect(409)).body.code).toBe(
      'window_has_opened',
    );
    await save(id, { ...later, closesOn: '2026-11-17' }).expect(200);
    // For those who were too late.
    at(t, '2026-11-20T15:00:00Z');
    await save(id, { ...later, closesOn: '2026-11-25' }).expect(200);
    await save(id, { ...later, closesOn: '2026-11-19' }).expect(422);

    const next = { opensOn: '2027-11-01', closesOn: '2027-11-15', startsOn: '2028-01-01' };
    const { id: planned } = await created(next);
    await f.ines.client.delete(`${url}/${planned}`).expect(204);
    expect(await t.prisma.enrolmentWindow.count()).toBe(1);
    const last = await t.prisma.auditEntry.findFirstOrThrow({ orderBy: { id: 'desc' } });
    expect(last).toMatchObject({ action: 'enrolment_window.removed', details: next });
  });

  it('are managed by nobody else, and do not exist for another company', async () => {
    const { id } = await created(autumn);
    for (const { client } of [f.petra, f.hana, f.sol, f.greta]) {
      await client.post(url).send(autumn).expect(403);
      await client.put(`${url}/${id}`).send(autumn).expect(403);
      await client.delete(`${url}/${id}`).expect(403);
    }
    await t.http().get(url).expect(401);
    const other = await fernhill(t);
    await other.ines.client.put(`${url}/${id}`).send(autumn).expect(404);
    await other.ines.client.delete(`${url}/${id}`).expect(404);
    expect((await other.petra.client.get(url).expect(200)).body).toEqual({ items: [] });
    await other.ines.client.post(url).send(autumn).expect(201);
  });
});
