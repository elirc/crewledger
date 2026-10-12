import type { TimeZoneList } from '@crewledger/contracts';
import type { AssignedRole, Company } from '@crewledger/db';
import { startApp, type TestApp } from '../app';

const url = '/api/app/company';

describe('the company of whoever is signed in', () => {
  let t: TestApp;
  let company: Company;
  beforeAll(async () => {
    t = await startApp();
  });
  beforeEach(async () => {
    await t.reset();
    company = await t.make.company({
      slug: 'harbour',
      name: 'Harbour Tea',
      timeZone: 'Asia/Tokyo',
    });
  });
  afterAll(() => t.stop());

  const signIn = async (...roles: AssignedRole[]) =>
    t.as(await t.make.user(company.id, { employee: await t.make.employee(company.id), roles }));

  it('can be read by everyone who works there', async () => {
    const res = await (await signIn()).get(url).expect(200);
    expect(res.body).toEqual({
      id: company.id,
      slug: 'harbour',
      name: 'Harbour Tea',
      timeZone: 'Asia/Tokyo',
      currency: 'USD',
      weekStartsOn: 1,
    });
  });

  it('is changed by a company admin, and the audit log says from what to what', async () => {
    const other = await t.make.company({ name: 'Other' });
    const user = await t.make.user(company.id, { roles: ['company_admin'] });
    const admin = await t.as(user);

    const change = { name: 'Harbour Tea and Coffee', timeZone: 'Asia/Kolkata', weekStartsOn: 7 };
    const res = await admin.patch(url).send(change).expect(200);
    expect(res.body).toMatchObject(change);
    expect((await admin.get(url)).body).toEqual(res.body);

    expect(await t.prisma.auditEntry.findMany()).toEqual([
      expect.objectContaining({
        companyId: company.id,
        actorId: user.id,
        action: 'company.updated',
        targetId: company.id,
        details: {
          changes: {
            name: { from: 'Harbour Tea', to: 'Harbour Tea and Coffee' },
            timeZone: { from: 'Asia/Tokyo', to: 'Asia/Kolkata' },
            weekStartsOn: { from: 1, to: 7 },
          },
        },
      }),
    ]);
    const untouched = await t.prisma.company.findUniqueOrThrow({
      where: { id: other.id },
      include: { settings: true },
    });
    expect(untouched).toMatchObject({ name: 'Other', settings: { weekStartsOn: 1 } });
  });

  it('keeps what a change leaves out, and records nothing when nothing changed', async () => {
    const admin = await signIn('company_admin');
    await admin.patch(url).send({ weekStartsOn: 6 }).expect(200);
    const res = await admin.patch(url).send({ weekStartsOn: 6, name: 'Harbour Tea' }).expect(200);
    expect(res.body).toMatchObject({
      name: 'Harbour Tea',
      timeZone: 'Asia/Tokyo',
      weekStartsOn: 6,
    });
    expect(await t.prisma.auditEntry.count()).toBe(1);
  });

  it('records what each change replaced, when two admins save at once', async () => {
    const admins = [await signIn('company_admin'), await signIn('company_admin')];
    const names = ['Harbour Tea and Coffee', 'Harbour Drinks'];
    const answers = await Promise.all(
      admins.map((admin, i) => admin.patch(url).send({ name: names[i] })),
    );
    expect(answers.map((res) => res.status)).toEqual([200, 200]);

    const entries = await t.prisma.auditEntry.findMany({ orderBy: { id: 'asc' } });
    const changes = entries.map(
      ({ details }) =>
        (details as { changes: { name: { from: string; to: string } } }).changes.name,
    );
    const first = changes.find(({ from }) => from === 'Harbour Tea')!;
    const second = changes.find(({ from }) => from !== 'Harbour Tea')!;
    expect(second.from).toBe(first.to);
    expect((await t.prisma.company.findFirstOrThrow()).name).toBe(second.to);
  });

  it('is not changed by anyone else', async () => {
    const hr = await signIn('hr_partner', 'payroll_admin');
    const res = await hr.patch(url).send({ name: 'Mine now' }).expect(403);
    expect(res.body.code).toBe('forbidden');
    await t.http().get(url).expect(401);
    await t.http().patch(url).send({ name: 'Mine now' }).expect(401);

    const system = await t.as(await t.make.user(null, { roles: ['system_admin'] }));
    await system.get(url).expect(403);
    await system.patch(url).send({ name: 'Mine now' }).expect(403);
    expect((await t.prisma.company.findFirstOrThrow()).name).toBe('Harbour Tea');
  });

  it('never changes its currency', async () => {
    const admin = await signIn('company_admin');
    const res = await admin.patch(url).send({ name: 'New', currency: 'EUR' }).expect(422);
    expect(res.body.code).toBe('validation_failed');
    expect((await admin.get(url)).body).toMatchObject({ name: 'Harbour Tea', currency: 'USD' });
  });

  it('offers the time zones that it can have, and only to those who choose one', async () => {
    const admin = await signIn('company_admin');
    const { items } = (await admin.get(`${url}/time-zones`).expect(200)).body as TimeZoneList;
    expect(items).toEqual(
      expect.arrayContaining(['America/Chicago', 'Asia/Kolkata', 'Etc/UTC', 'Europe/Oslo']),
    );
    expect(items.filter((name) => /^(EST|UTC|GMT|Etc\/GMT.*)$/.test(name))).toEqual([]);
    expect(items).toEqual([...items].sort());
    // The first and the last stand for the rest: what is on the list can be chosen.
    for (const timeZone of [items[0], items.at(-1)]) {
      await admin.patch(url).send({ timeZone }).expect(200);
    }
    await (await signIn('hr_partner', 'payroll_admin')).get(`${url}/time-zones`).expect(403);
    await t.http().get(`${url}/time-zones`).expect(401);
  });

  // Intl takes the second one because it ignores case. PostgreSQL lists only the exact name.
  it.each(['Mars/Olympus', 'America/chicago', '+01:00'])(
    'refuses %s as a time zone and points at the field',
    async (timeZone) => {
      const admin = await signIn('company_admin');
      const res = await admin.patch(url).send({ timeZone }).expect(422);
      expect(res.body).toMatchObject({
        code: 'validation_failed',
        errors: [{ path: 'timeZone', message: 'Choose a time zone such as Europe/Oslo' }],
      });
      await admin.get(url).expect(200);
    },
  );
});
