import { toDate, type Day } from '@crewledger/dates';
import type { AssignedRole, Company } from '@crewledger/db';
import { CalendarService } from '../../src/modules/companies';
import { startApp, type TestApp } from '../app';

const url = '/api/app/holiday-calendars';
const choice = '/api/app/company/holiday-calendar';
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
  const use = (who: Company, calendarId: string, from = '2024-01-01') =>
    t.prisma.holidayCalendarChoice.create({
      data: { companyId: who.id, calendarId, effectiveFrom: toDate(from) },
    });
  const daysOf = async (who: Company) => {
    const list = await t.app.get(CalendarService).holidaysBetween(who.id, year.from, year.to);
    return list.map(({ day }) => day);
  };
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
      expect(await daysOf(company)).toEqual([]);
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

    it('are not known for a year that nobody has filled in', async () => {
      const unknown = (from: Day, to: Day) =>
        t.app.get(CalendarService).emptyYears(company.id, from, to);
      // Without a calendar there is nothing to fill in.
      expect(await unknown('2025-01-01', '2028-01-01')).toEqual([]);
      await use(company, await calendar(null, 'Norvale', ['2026-05-04']), '2026-03-01');
      expect(await unknown('2025-01-01', '2028-01-01')).toEqual([2027]);
      expect(await unknown('2026-06-01', '2027-01-01')).toEqual([]);
      expect(await unknown('2026-06-01', '2027-01-02')).toEqual([2027]);
    });

    it('are for people who are signed in', async () => {
      await t.http().get('/api/app/holidays').query(year).expect(401);
    });
  });

  describe('choosing a calendar', () => {
    it('counts from a day on, so that months before a switch keep their holidays', async () => {
      // Both have 1 October, the day of the switch. It must come back once.
      const days = ['2026-05-04', '2026-09-30', '2026-10-01', '2026-12-24'];
      const norvale = await calendar(null, 'Norvale', days);
      const eastmere = await calendar(null, 'Eastmere', ['2026-07-02', '2026-10-01', '2026-12-31']);
      const admin = await signIn(company, 'company_admin');
      await admin.put(choice).send({ calendarId: norvale, from: '2026-01-01' }).expect(200);
      expect(await daysOf(company)).toEqual(days);

      const res = await admin.put(choice).send({ calendarId: eastmere, from: '2026-10-01' });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        choices: [
          { calendarId: norvale, from: '2026-01-01' },
          { calendarId: eastmere, from: '2026-10-01' },
        ],
      });
      expect(await daysOf(company)).toEqual([
        '2026-05-04',
        '2026-09-30',
        '2026-10-01',
        '2026-12-31',
      ]);
    });

    it('can end without a new one, and has no holidays before the first', async () => {
      const norvale = await calendar(null, 'Norvale', ['2026-01-01', '2026-05-04', '2026-12-24']);
      const admin = await signIn(company, 'company_admin');
      await admin.put(choice).send({ calendarId: norvale, from: '2026-02-01' }).expect(200);
      await admin.put(choice).send({ calendarId: null, from: '2026-06-01' }).expect(200);
      expect(await daysOf(company)).toEqual(['2026-05-04']);
    });

    it('takes the place of later choices, and the audit log keeps those', async () => {
      const norvale = await calendar(null, 'Norvale');
      const eastmere = await calendar(null, 'Eastmere');
      await use(company, norvale, '2026-01-01');
      await use(company, eastmere, '2027-01-01');
      await use(other, eastmere, '2027-01-01');
      const admin = await signIn(company, 'company_admin');
      const res = await admin.put(choice).send({ calendarId: eastmere, from: '2026-07-01' });
      expect(res.body.choices).toEqual([
        { calendarId: norvale, from: '2026-01-01' },
        { calendarId: eastmere, from: '2026-07-01' },
      ]);
      expect(await t.prisma.holidayCalendarChoice.count({ where: { companyId: other.id } })).toBe(
        1,
      );
      expect(await t.prisma.auditEntry.findMany()).toEqual([
        expect.objectContaining({
          companyId: company.id,
          action: 'holiday_calendar.chosen',
          details: {
            calendarId: eastmere,
            from: '2026-07-01',
            replaced: [{ calendarId: eastmere, from: '2027-01-01' }],
          },
        }),
      ]);
    });

    it('leaves one choice when two admins choose for the same day at once', async () => {
      const calendars = [await calendar(null, 'Norvale'), await calendar(null, 'Eastmere')];
      const admin = await signIn(company, 'company_admin');
      const answers = await Promise.all(
        calendars.map((calendarId) => admin.put(choice).send({ calendarId, from: '2026-01-01' })),
      );
      expect(answers.map((res) => res.status)).toEqual([200, 200]);
      expect(await t.prisma.holidayCalendarChoice.count()).toBe(1);
    });

    it('is limited to shared calendars and those of the company', async () => {
      const theirs = await calendar(other, 'Theirs', ['2026-06-01']);
      const shared = await calendar(null, 'Norvale');
      const ours = await calendar(company, 'Ours');
      const admin = await signIn(company, 'company_admin');

      await admin.get(`${url}/${theirs}/holidays`).query(year).expect(404);
      await admin.put(choice).send({ calendarId: theirs, from: '2026-01-01' }).expect(404);
      expect((await admin.get(url).expect(200)).body).toEqual({
        items: [
          { id: shared, name: 'Norvale', shared: true },
          { id: ours, name: 'Ours', shared: false },
        ],
        choices: [],
      });
    });

    it('is up to a company admin', async () => {
      const body = { calendarId: await calendar(null, 'Norvale'), from: '2026-01-01' };
      const hr = await signIn(company, 'hr_partner', 'payroll_admin');
      await hr.put(choice).send(body).expect(403);
      await t.http().put(choice).send(body).expect(401);
      expect(await t.prisma.holidayCalendarChoice.count()).toBe(0);
    });
  });

  describe('changing a calendar', () => {
    it('starts with a copy of a shared one, which stays as it was, and then counts', async () => {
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
      const chosen = { calendarId: created.body.id as string, from: '2026-01-01' };
      await admin.put(choice).send(chosen).expect(200);
      expect((await admin.get('/api/app/holidays').query(year)).body.items).toEqual([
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
        {
          action: 'holiday.removed',
          details: { day: '2026-05-04', name: 'Day 2026-05-04' },
        },
        { action: 'holiday_calendar.chosen', details: { ...chosen, replaced: [] } },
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
