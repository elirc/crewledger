import type { User } from '@crewledger/db';
import { Clock } from '../../src/platform/clock';
import { startApp, type TestApp } from '../app';

const url = '/api/app/platform/companies';
const northPier = {
  slug: 'north-pier',
  name: 'North Pier',
  timeZone: 'Europe/Oslo',
  currency: 'NOK',
  admin: { email: 'ada@north-pier.example', displayName: 'Ada Berg' },
};

describe('companies, for system administrators', () => {
  let t: TestApp;
  let support: User;
  beforeAll(async () => {
    t = await startApp();
  });
  beforeEach(async () => {
    await t.reset();
    support = await t.make.user(null, { roles: ['system_admin'] });
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => t.stop());

  describe('list', () => {
    it('counts who is employed on the company day, and shows nothing about them', async () => {
      // Still 30 September in Chicago.
      jest.spyOn(t.app.get(Clock), 'now').mockReturnValue(new Date('2026-10-01T02:30:00Z'));
      const company = await t.make.company({ name: 'Harbour Tea', timeZone: 'America/Chicago' });
      const works = await t.make.employee(company.id);
      await t.make.employee(company.id, { endDate: '2026-10-01' });
      await t.make.employee(company.id, { endDate: '2026-09-30' });
      await t.make.employee(company.id, { startDate: '2026-10-01' });
      await t.make.user(company.id, { employee: works });
      const closed = await t.make.user(company.id);
      await t.prisma.user.update({ where: { id: closed.id }, data: { disabledAt: new Date() } });

      const res = await (await t.as(support)).get(url).expect(200);
      expect(res.body).toEqual({
        items: [
          {
            id: company.id,
            slug: company.slug,
            name: 'Harbour Tea',
            timeZone: 'America/Chicago',
            currency: 'USD',
            status: 'active',
            createdAt: company.createdAt.toISOString(),
            employeeCount: 2,
            userCount: 1,
          },
        ],
        nextCursor: null,
      });
    });

    it('goes through all pages by name, also when two companies share one', async () => {
      for (const name of ['Birch', 'Alder', 'Birch', 'Cedar']) await t.make.company({ name });
      const client = await t.as(support);
      const names: string[] = [];
      const ids = new Set<string>();
      let cursor: string | null = null;
      do {
        const query = cursor ? { limit: 2, cursor } : { limit: 2 };
        const res = await client.get(url).query(query).expect(200);
        for (const item of res.body.items as { id: string; name: string }[]) {
          names.push(item.name);
          ids.add(item.id);
        }
        cursor = res.body.nextCursor as string | null;
      } while (cursor);
      expect(names).toEqual(['Alder', 'Birch', 'Birch', 'Cedar']);
      expect(ids.size).toBe(4);
    });
  });

  describe('opening a company', () => {
    it('adds its settings and a first admin who has no password yet', async () => {
      const res = await (await t.as(support)).post(url).send(northPier).expect(201);
      expect(res.body).toMatchObject({
        slug: 'north-pier',
        status: 'active',
        currency: 'NOK',
        employeeCount: 0,
        userCount: 1,
      });

      const admin = await t.prisma.user.findUniqueOrThrow({
        where: { email: 'ada@north-pier.example' },
        include: { roles: true },
      });
      expect(admin).toMatchObject({
        companyId: res.body.id,
        employeeId: null,
        passwordHash: null,
        roles: [{ role: 'company_admin' }],
      });
      const client = await t.as(admin);
      await client.patch('/api/app/company').send({ weekStartsOn: 7 }).expect(200);

      expect(await t.prisma.auditEntry.findFirst()).toMatchObject({
        companyId: res.body.id,
        actorId: support.id,
        actorType: 'system',
        action: 'company.created',
        details: { firstAdminId: admin.id },
      });
    });

    it('says which of the two names is taken, and leaves nothing behind', async () => {
      const client = await t.as(support);
      await client.post(url).send(northPier).expect(201);

      const sameSlug = { ...northPier, admin: { ...northPier.admin, email: 'b@pier.example' } };
      expect((await client.post(url).send(sameSlug).expect(409)).body).toMatchObject({
        code: 'slug_taken',
        errors: [{ path: 'slug' }],
      });
      const sameEmail = {
        ...northPier,
        slug: 'south-pier',
        admin: { ...northPier.admin, email: 'ADA@north-pier.example' },
      };
      expect((await client.post(url).send(sameEmail).expect(409)).body).toMatchObject({
        code: 'email_taken',
        errors: [{ path: 'admin.email' }],
      });
      expect(await t.prisma.company.count()).toBe(1);
      expect(await t.prisma.companySettings.count()).toBe(1);
    });

    it('opens one company when the same request arrives twice at once', async () => {
      const client = await t.as(support);
      const answers = await Promise.all([1, 2].map(() => client.post(url).send(northPier)));
      expect(answers.map((res) => res.status).sort()).toEqual([201, 409]);
      expect(await t.prisma.company.count()).toBe(1);
    });

    it('refuses a currency that does not have two decimal places', async () => {
      const client = await t.as(support);
      const res = await client.post(url).send({ ...northPier, currency: 'JPY' });
      expect(res.status).toBe(422);
      expect(res.body.errors).toEqual([expect.objectContaining({ path: 'currency' })]);
      expect(await t.prisma.company.count()).toBe(0);
    });
  });

  describe('suspending', () => {
    it('ends every session of that company for good, and of no other', async () => {
      const company = await t.make.company();
      const people = [await t.make.user(company.id), await t.make.user(company.id)];
      const employee = await t.make.employee(company.id);
      people.push(await t.make.user(company.id, { employee }));
      const clients = await Promise.all(people.map((user) => t.as(user)));
      const other = await t.make.company();
      const neighbour = await t.as(
        await t.make.user(other.id, { employee: await t.make.employee(other.id) }),
      );
      const client = await t.as(support);

      const res = await client.post(`${url}/${company.id}/suspend`).expect(200);
      expect(res.body.status).toBe('suspended');
      for (const ended of clients) await ended.get('/api/app/company').expect(401);
      await neighbour.get('/api/app/company').expect(200);

      const back = await client.post(`${url}/${company.id}/reactivate`).expect(200);
      expect(back.body.status).toBe('active');
      for (const ended of clients) await ended.get('/api/app/company').expect(401);
      const again = await t.as(people[2]!);
      await again.get('/api/app/company').expect(200);
    });

    it('does not revive a session that was opened while the company was suspended', async () => {
      const company = await t.make.company();
      const user = await t.make.user(company.id, { employee: await t.make.employee(company.id) });
      const client = await t.as(support);
      await client.post(`${url}/${company.id}/suspend`).expect(200);
      const late = await t.as(user);
      await client.post(`${url}/${company.id}/reactivate`).expect(200);
      await late.get('/api/app/company').expect(401);
    });

    it('is recorded once, however often it is asked for', async () => {
      const { id } = await t.make.company();
      const client = await t.as(support);
      await client.post(`${url}/${id}/suspend`).expect(200);
      await client.post(`${url}/${id}/suspend`).expect(200);
      await client.post(`${url}/${id}/reactivate`).expect(200);
      const entries = await t.prisma.auditEntry.findMany({ orderBy: { id: 'asc' } });
      const about = { companyId: id, actorType: 'system', targetType: 'company', targetId: id };
      expect(entries).toMatchObject([
        { ...about, action: 'company.suspended' },
        { ...about, action: 'company.reactivated' },
      ]);
    });

    it('answers 404 for a company that does not exist', async () => {
      const client = await t.as(support);
      const unknown = '0197a5b0-0000-7000-8000-000000000001';
      const res = await client.post(`${url}/${unknown}/suspend`).expect(404);
      expect(res.body.code).toBe('not_found');
    });
  });

  it('is closed to guests and to the admins of a company, also for their own', async () => {
    const company = await t.make.company();
    const admin = await t.as(await t.make.user(company.id, { roles: ['company_admin'] }));
    for (const [client, status] of [
      [admin, 403],
      [t.http(), 401],
    ] as const) {
      await client.get(url).expect(status);
      await client.post(url).send(northPier).expect(status);
      await client.post(`${url}/${company.id}/suspend`).expect(status);
      await client.post(`${url}/${company.id}/reactivate`).expect(status);
    }
    expect(await t.prisma.company.findMany()).toEqual([
      expect.objectContaining({ status: 'active' }),
    ]);
  });
});
