import { toDate, type Day } from '@crewledger/dates';
import type { AssignedRole, Company } from '@crewledger/db';
import { CalendarService } from '../../src/modules/companies';
import { startApp, type TestApp } from '../app';

const url = '/api/app/holiday-calendars';
const year = { from: '2026-01-01', to: '2027-01-01' };

describe('public holidays', () => {
  let t: TestApp;
  let company: Company;
  let other: Company;
  beforeAll(async () => {
    t = await startApp();
  });
  beforeEach(async () => {
    await t.reset();
    company = await t.make.company();
    other = await t.make.company();
  });
  afterAll(() => t.stop());

  /** Shared with every company when `owner` is null. */
  const calendar = async (owner: Company | null, name: string, days: Day[] = []) => {
    const { id } = await t.prisma.holidayCalendar.create({
      data: {
        companyId: owner?.id,
        name,
        holidays: { create: days.map((day) => ({ day: toDate(day), name: `Day ${day}` })) },
      },
    });
    return id;
  };
  const use = (who: Company, holidayCalendarId: string) =>
    t.prisma.companySettings.update({ where: { companyId: who.id }, data: { holidayCalendarId } });
  const signIn = async (who: Company, ...roles: AssignedRole[]) =>
    t.as(await t.make.user(who.id, { employee: await t.make.employee(who.id), roles }));

  describe('of the calendar a company uses', () => {
    it('are listed in order, with the first day and without the last', async () => {
      const days = ['2026-12-25', '2026-10-05', '2026-10-01', '2026-11-01', '2026-09-30'];
      await use(company, await calendar(null, 'Norvale', days));
      const res = await (
        await signIn(company)
      )
        .get('/api/app/holidays')
        .query({ from: '2026-10-01', to: '2026-11-01' })
        .expect(200);
      expect(res.body).toEqual({
        items: [
          { day: '2026-10-01', name: 'Day 2026-10-01' },
          { day: '2026-10-05', name: 'Day 2026-10-05' },
        ],
      });
    });

    it('do not mix with those of another company or of a calendar nobody chose', async () => {
      await use(company, await calendar(null, 'Norvale', ['2026-05-04']));
      await use(other, await calendar(other, 'Theirs', ['2026-06-01']));
      await calendar(company, 'Ours, not chosen', ['2026-07-01']);
      const service = t.app.get(CalendarService);
      const daysOf = async (who: Company) =>
        (await service.holidaysBetween(who.id, year.from, year.to)).map(({ day }) => day);
      expect(await daysOf(company)).toEqual(['2026-05-04']);
      expect(await daysOf(other)).toEqual(['2026-06-01']);
    });

    it('are none when the company has not chosen a calendar', async () => {
      await calendar(null, 'Norvale', ['2026-05-04']);
      const res = await (await signIn(company)).get('/api/app/holidays').query(year).expect(200);
      expect(res.body).toEqual({ items: [] });
    });

    it('stay hidden if a company was linked to the calendar of another one', async () => {
      await use(company, await calendar(other, 'Theirs', ['2026-06-01']));
      const service = t.app.get(CalendarService);
      expect(await service.holidaysBetween(company.id, year.from, year.to)).toEqual([]);
    });

    it.each([
      { from: '2026-02-01', to: '2026-02-01' },
      { from: '2026-02-01', to: '2026-02-30' },
      { from: '0000-01-01', to: '2026-02-01' },
      { from: '2026-02-01' },
    ])('need a range that makes sense, unlike %j', async (query) => {
      const client = await signIn(company);
      const res = await client.get('/api/app/holidays').query(query).expect(422);
      expect(res.body.code).toBe('validation_failed');
    });

    it('are for people who are signed in', async () => {
      await t.http().get('/api/app/holidays').query(year).expect(401);
    });
  });

  describe('choosing a calendar', () => {
    it('is up to a company admin, who can also go back to none', async () => {
      const norvale = await calendar(null, 'Norvale', ['2026-05-04']);
      const admin = await signIn(company, 'company_admin');
      const listed = async () =>
        (await admin.get('/api/app/holidays').query(year)).body.items as unknown[];

      const res = await admin.patch('/api/app/company').send({ holidayCalendarId: norvale });
      expect(res.status).toBe(200);
      expect(res.body.holidayCalendarId).toBe(norvale);
      expect(await listed()).toHaveLength(1);
      await admin.patch('/api/app/company').send({ holidayCalendarId: null }).expect(200);
      expect(await listed()).toHaveLength(0);

      const hr = await signIn(company, 'hr_partner');
      await hr.patch('/api/app/company').send({ holidayCalendarId: norvale }).expect(403);
    });

    it('is limited to shared calendars and those of the company', async () => {
      const theirs = await calendar(other, 'Theirs', ['2026-06-01']);
      const shared = await calendar(null, 'Norvale');
      const ours = await calendar(company, 'Ours');
      const admin = await signIn(company, 'company_admin');

      expect((await admin.get(url).expect(200)).body.items).toEqual([
        { id: shared, name: 'Norvale', shared: true },
        { id: ours, name: 'Ours', shared: false },
      ]);
      await admin.get(`${url}/${theirs}/holidays`).query(year).expect(404);
      await admin.patch('/api/app/company').send({ holidayCalendarId: theirs }).expect(404);
      expect((await admin.get('/api/app/company')).body.holidayCalendarId).toBeNull();
    });
  });

  describe('changing a calendar', () => {
    it('starts with a copy of a shared one, which stays as it was', async () => {
      const shared = await calendar(null, 'Norvale', ['2026-01-01', '2026-05-04']);
      const user = await t.make.user(company.id, { roles: ['company_admin'] });
      const admin = await t.as(user);
      const created = await admin
        .post(url)
        .send({ name: 'Norvale and us', copyFromId: shared })
        .expect(201);
      expect(created.body).toEqual({
        id: expect.any(String),
        name: 'Norvale and us',
        shared: false,
      });

      const days = `${url}/${created.body.id}/holidays`;
      const added = { day: '2026-08-14', name: 'Our birthday' };
      expect((await admin.post(days).send(added).expect(201)).body).toEqual(added);
      await admin.delete(`${days}/2026-05-04`).expect(204);
      expect((await admin.get(days).query(year)).body.items).toEqual([
        { day: '2026-01-01', name: 'Day 2026-01-01' },
        added,
      ]);
      const original = await admin.get(`${url}/${shared}/holidays`).query(year).expect(200);
      expect(original.body.items).toHaveLength(2);

      const entries = await t.prisma.auditEntry.findMany({ orderBy: { id: 'asc' } });
      expect(entries.map(({ action, details }) => ({ action, details }))).toEqual([
        {
          action: 'holiday_calendar.created',
          details: { name: 'Norvale and us', copyFromId: shared },
        },
        { action: 'holiday.added', details: added },
        { action: 'holiday.removed', details: { day: '2026-05-04' } },
      ]);
      expect(entries.every((e) => e.companyId === company.id && e.actorId === user.id)).toBe(true);
    });

    it('never puts two holidays on one day, because each of them is paid', async () => {
      const ours = await calendar(company, 'Ours');
      const admin = await signIn(company, 'company_admin');
      const answers = await Promise.all(
        ['Founders Day', 'Picnic'].map((name) =>
          admin.post(`${url}/${ours}/holidays`).send({ day: '2026-07-02', name }),
        ),
      );
      expect(answers.map((res) => res.status).sort()).toEqual([201, 409]);
      expect(answers.find((res) => res.status === 409)!.body.code).toBe('holiday_exists');
      expect(await t.prisma.publicHoliday.count()).toBe(1);
    });

    it('is refused for a shared calendar, and one of another company does not exist', async () => {
      const shared = await calendar(null, 'Norvale', ['2026-05-04']);
      const theirs = await calendar(other, 'Theirs', ['2026-05-04']);
      const admin = await signIn(company, 'company_admin');
      for (const [id, status, code] of [
        [shared, 403, 'calendar_is_shared'],
        [theirs, 404, 'not_found'],
      ] as const) {
        const added = await admin
          .post(`${url}/${id}/holidays`)
          .send({ day: '2026-07-02', name: 'Mine' });
        expect([added.status, added.body.code]).toEqual([status, code]);
        const removed = await admin.delete(`${url}/${id}/holidays/2026-05-04`);
        expect([removed.status, removed.body.code]).toEqual([status, code]);
      }
      await admin.post(url).send({ name: 'Copy', copyFromId: theirs }).expect(404);
      expect(await t.prisma.publicHoliday.count()).toBe(2);
      expect(await t.prisma.holidayCalendar.count()).toBe(2);
    });

    it('is refused for everyone but a company admin', async () => {
      const ours = await calendar(company, 'Ours', ['2026-05-04']);
      const others = await signIn(company, 'hr_partner', 'payroll_admin');
      await others.post(url).send({ name: 'Mine' }).expect(403);
      await others
        .post(`${url}/${ours}/holidays`)
        .send({ day: '2026-07-02', name: 'Mine' })
        .expect(403);
      await others.delete(`${url}/${ours}/holidays/2026-05-04`).expect(403);
      await others.get(`${url}/${ours}/holidays`).query(year).expect(200);
      expect(await t.prisma.publicHoliday.count()).toBe(1);
    });

    it('says so when the name is taken or the day is not a holiday', async () => {
      const ours = await calendar(company, 'Ours');
      await calendar(other, 'Theirs');
      const admin = await signIn(company, 'company_admin');
      const taken = await admin.post(url).send({ name: 'Ours' }).expect(409);
      expect(taken.body.code).toBe('calendar_name_taken');
      await admin.post(url).send({ name: 'Theirs' }).expect(201);
      await admin.delete(`${url}/${ours}/holidays/2026-05-04`).expect(404);
      await admin.delete(`${url}/${ours}/holidays/2026-05-40`).expect(422);
    });
  });
});
