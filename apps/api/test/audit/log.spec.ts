import type { AuditLogEntry } from '@crewledger/contracts';
import type { Prisma } from '@crewledger/db';
import { startApp, type TestApp } from '../app';
import { fernhill, type Fernhill } from '../approvals/fernhill';

const url = '/api/app/audit';
const id = (n: number) => `0197a5b0-0000-7000-9000-${String(n).padStart(12, '0')}`;

describe('the audit log', () => {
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

  /** An entry about thing number `n`, made by Ines unless you say otherwise. */
  const entry = (n: number, at: string, data: Partial<Prisma.AuditEntryCreateManyInput> = {}) =>
    t.prisma.auditEntry.create({
      data: {
        companyId: f.companyId,
        actorType: 'user',
        actorId: f.ines.user.id,
        action: 'probe.changed',
        targetType: 'probe',
        targetId: id(n),
        createdAt: new Date(at),
        ...data,
      },
    });
  /** The numbers of the things that the entries are about. */
  const numbers = (items: AuditLogEntry[]) =>
    items.map(({ target }) => Number(target.id.slice(-12)));
  const read = async (query: Record<string, string> = {}) => {
    const res = await f.ines.client.get(url).query(query).expect(200);
    return numbers(res.body.items as AuditLogEntry[]);
  };

  it('shows a company admin who did what', async () => {
    await f.ines.client.patch('/api/app/company').send({ name: 'Fernhill' }).expect(200);
    const res = await f.ines.client.get(url).expect(200);
    expect(res.body).toEqual({
      items: [
        {
          id: expect.any(String),
          at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/),
          action: 'company.updated',
          actor: { type: 'user', id: f.ines.user.id, name: f.ines.user.displayName },
          target: { type: 'company', id: f.companyId },
          details: { changes: { name: { from: expect.any(String), to: 'Fernhill' } } },
        },
      ],
      nextCursor: null,
    });
  });

  it('is only for company admins', async () => {
    for (const { client } of [f.petra, f.hana, f.sol, f.greta]) await client.get(url).expect(403);
    await t.http().get(url).expect(401);
    const system = await t.as(await t.make.user(null, { roles: ['system_admin'] }));
    await system.get(url).expect(403);
    const former = await f.person('Dele', f.marta, {
      roles: ['company_admin'],
      endDate: '2025-03-01',
    });
    await former.client.get(url).expect(403);
  });

  it('has nothing from another company or about the platform', async () => {
    const other = await fernhill(t);
    const theirs = await entry(1, '2026-10-01T10:00:00Z', { companyId: other.companyId });
    await entry(2, '2026-10-01T10:00:00Z', { companyId: null });
    await entry(3, '2026-10-01T10:00:00Z');
    expect(await read()).toEqual([3]);
    expect(await read({ targetId: id(1) })).toEqual([]);

    const res = await f.ines.client.get(url).query({ cursor: theirs.id }).expect(422);
    expect(res.body.code).toBe('invalid_cursor');
  });

  it('says that support did something, but not who', async () => {
    const support = await t.make.user(null, { roles: ['system_admin'] });
    await entry(1, '2026-10-01T10:00:00Z', { actorType: 'system', actorId: support.id });
    await entry(2, '2026-10-01T09:00:00Z', { actorType: 'apiKey', actorId: id(9) });
    const res = await f.ines.client.get(url).expect(200);
    expect(res.body.items).toMatchObject([
      { actor: { type: 'system', name: null } },
      { actor: { type: 'apiKey', id: id(9), name: null } },
    ]);
    expect(res.text).not.toContain(support.displayName);
  });

  it('comes in pages, newest first, also when two entries have the same time', async () => {
    await entry(1, '2026-10-01T10:00:00Z');
    await entry(2, '2026-10-03T10:00:00Z');
    await entry(3, '2026-10-03T10:00:00Z');
    await entry(4, '2026-10-03T10:00:00Z');
    await entry(5, '2026-10-02T10:00:00Z');

    const seen: number[] = [];
    let cursor: string | null = null;
    do {
      const query: Record<string, string | number> = { limit: 2, ...(cursor && { cursor }) };
      const res = await f.ines.client.get(url).query(query).expect(200);
      seen.push(...numbers(res.body.items as AuditLogEntry[]));
      cursor = res.body.nextCursor as string | null;
      // Something that happens while you read does not move the pages.
      await entry(9, '2026-10-20T10:00:00Z');
    } while (cursor);
    expect(seen).toEqual([4, 3, 2, 5, 1]);
  });

  it('can be filtered by what, who and which', async () => {
    await entry(1, '2026-10-04T10:00:00Z');
    await entry(2, '2026-10-03T10:00:00Z', { action: 'probe.removed' });
    await entry(3, '2026-10-02T10:00:00Z', { actorId: f.sol.user.id });
    await entry(4, '2026-10-01T10:00:00Z', { targetType: 'robot', actorId: f.sol.user.id });

    expect(await read({ action: 'probe.removed' })).toEqual([2]);
    expect(await read({ action: 'probe' })).toEqual([]);
    expect(await read({ actorId: f.sol.user.id })).toEqual([3, 4]);
    expect(await read({ targetType: 'robot' })).toEqual([4]);
    expect(await read({ targetType: 'probe', targetId: id(3) })).toEqual([3]);
    expect(await read({ actorId: f.sol.user.id, action: 'probe.removed' })).toEqual([]);
  });

  it('can be limited to a time, with the start and without the end', async () => {
    await entry(1, '2026-10-01T21:59:59.999Z');
    await entry(2, '2026-10-01T22:00:00Z');
    await entry(3, '2026-10-02T21:59:59.999Z');
    await entry(4, '2026-10-02T22:00:00Z');
    // 2 October for someone two hours ahead of UTC.
    const day = { from: '2026-10-02T00:00:00+02:00', to: '2026-10-03T00:00:00+02:00' };
    expect(await read(day)).toEqual([3, 2]);
    expect(await read({ from: day.to })).toEqual([4]);
    expect(await read({ to: day.from })).toEqual([1]);
  });

  it.each([
    { from: 'yesterday' },
    { from: '2026-10-02' },
    { from: '0000-01-01T00:00:00Z' },
    { to: '9999-12-31T23:59:59-23:59' },
    { from: '2026-10-02T00:00:00Z', to: '2026-10-02T00:00:00Z' },
    { actorId: 'ines' },
    { cursor: 'next' },
    { limit: '1000' },
    { company: 'other' },
  ])('refuses %j', async (query) => {
    const res = await f.ines.client.get(url).query(query).expect(422);
    expect(res.body.code).toBe('validation_failed');
  });
});
