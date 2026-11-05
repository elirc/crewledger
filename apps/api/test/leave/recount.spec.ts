import type { LeaveRequestDetails } from '@crewledger/contracts';
import type { Day } from '@crewledger/dates';
import { LeaveService } from '../../src/modules/leave';
import { startApp, type TestApp } from '../app';
import { decide, fernhill, stepFor, type Fernhill, type Person } from '../approvals/fernhill';
import { addTypes, at, changeHours, chooseCalendar, give, ledgerOf, typeId } from './helpers';

describe('approved leave', () => {
  let t: TestApp;
  let f: Fernhill;
  let annual: string;
  let unpaid: string;

  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(() => t.stop());
  beforeEach(async () => {
    await t.reset();
    at(t, '2026-11-03T15:00:00Z');
    f = await fernhill(t);
    await addTypes(t, f.companyId);
    annual = await typeId(t, f.companyId, 'annual');
    unpaid = await typeId(t, f.companyId, 'unpaid');
    await give(t, f.sol, f.petra, annual, 4_800);
  });
  afterEach(() => jest.restoreAllMocks());

  const asked = async (person: Person, from: Day, to: Day, type = annual) => {
    const body = { typeId: type, from, to };
    const res = await person.client.post('/api/app/leave-requests').send(body).expect(201);
    return res.body as LeaveRequestDetails;
  };
  const approved = async (person: Person, approver: Person, from: Day, to: Day, type = annual) => {
    const request = await asked(person, from, to, type);
    await decide(approver, await stepFor(approver)).expect(204);
    await t.flushOutbox();
    return request;
  };
  const minutesOf = async (id: string) =>
    (await t.prisma.leaveRequest.findUniqueOrThrow({ where: { id } })).minutes;
  const ledger = () => ledgerOf(t, f.petra.employee.id);
  const leaveOf = (people: Person[], from: Day, to: Day, companyId = f.companyId) =>
    t.app.get(LeaveService).approvedLeave(
      companyId,
      people.map(({ employee }) => employee.id),
      from,
      to,
    );

  describe('for payroll', () => {
    it('comes by day, paid or not, without weekends, holidays and other days', async () => {
      await chooseCalendar(t, f.companyId, ['2026-11-11']);
      await changeHours(t, f.petra.employee.id, 1_200, '2026-11-16');
      await approved(f.petra, f.hana, '2026-11-10', '2026-11-18');
      await approved(f.petra, f.hana, '2026-11-18', '2026-11-19', unpaid);
      // Nobody has decided on this one.
      await asked(f.petra, '2026-11-19', '2026-11-20');

      const { id: employeeId } = f.petra.employee;
      const full = { employeeId, minutes: 480, paid: true };
      const part = { employeeId, minutes: 240, paid: true };
      expect(await leaveOf([f.petra, f.hana], '2026-11-12', '2026-11-30')).toEqual([
        { ...full, day: '2026-11-12' },
        { ...full, day: '2026-11-13' },
        { ...part, day: '2026-11-16' },
        { ...part, day: '2026-11-17' },
        { ...part, day: '2026-11-18', paid: false },
      ]);
      const before = await leaveOf([f.petra], '2026-11-01', '2026-11-12');
      expect(before).toEqual([{ ...full, day: '2026-11-10' }]);
      expect(await leaveOf([f.hana], '2026-11-01', '2026-12-01')).toEqual([]);
      const other = await fernhill(t);
      expect(await leaveOf([f.petra], '2026-11-01', '2026-12-01', other.companyId)).toEqual([]);
    });

    it('adds up to what the balance paid for it', async () => {
      // A fifth of 2,000 minutes and a bit is not a whole number.
      await changeHours(t, f.petra.employee.id, 2_003);
      const { minutes } = await approved(f.petra, f.hana, '2026-11-09', '2026-11-14');
      const days = await leaveOf([f.petra], '2026-11-01', '2026-12-01');
      expect(days.map((day) => day.minutes)).toEqual([401, 401, 401, 401, 401]);
      expect(minutes).toBe(2_005);
    });

    it('knows about a new holiday at once', async () => {
      const calendarId = await chooseCalendar(t, f.companyId, ['2026-01-01']);
      const { id } = await approved(f.petra, f.hana, '2026-11-09', '2026-11-11');
      await f.ines.client
        .post(`/api/app/holiday-calendars/${calendarId}/holidays`)
        .send({ day: '2026-11-10', name: 'New' })
        .expect(201);
      const days = await leaveOf([f.petra], '2026-11-01', '2026-12-01');
      expect(days.map(({ day }) => day)).toEqual(['2026-11-09']);
      expect(await minutesOf(id)).toBe(960);
    });
  });

  describe('when a holiday changes', () => {
    const holidays = (calendarId: string) => `/api/app/holiday-calendars/${calendarId}/holidays`;

    it('gives the day back, and takes it again', async () => {
      const calendarId = await chooseCalendar(t, f.companyId, ['2026-01-01']);
      const used = await approved(f.petra, f.hana, '2026-11-09', '2026-11-11');
      const waiting = await asked(f.petra, '2026-11-11', '2026-11-13');
      const gone = await asked(f.petra, '2026-11-16', '2026-11-18');
      await f.petra.client.post(`/api/app/leave-requests/${gone.id}/cancel`).expect(200);
      const before = await ledger();

      for (const day of ['2026-11-10', '2026-11-11', '2026-11-16']) {
        await f.ines.client.post(holidays(calendarId)).send({ day, name: 'New' }).expect(201);
      }
      await t.flushOutbox();
      expect(await minutesOf(used.id)).toBe(480);
      expect(await minutesOf(waiting.id)).toBe(480);
      expect(await minutesOf(gone.id)).toBe(960);
      const freed = [...before, 'annual release 480', 'annual release 480'].sort();
      expect(await ledger()).toEqual(freed);

      for (const day of ['2026-11-10', '2026-11-11']) {
        await f.ines.client.delete(`${holidays(calendarId)}/${day}`).expect(204);
      }
      await t.flushOutbox();
      expect(await minutesOf(used.id)).toBe(960);
      expect(await minutesOf(waiting.id)).toBe(960);
      expect(await ledger()).toEqual([...freed, 'annual hold -480', 'annual use -480'].sort());
    });

    it('counts again from the day on which another calendar starts', async () => {
      const early = await approved(f.petra, f.hana, '2026-11-09', '2026-11-11');
      const late = await approved(f.petra, f.hana, '2026-11-16', '2026-11-18');
      const calendarId = await chooseCalendar(t, f.companyId, ['2026-11-10', '2026-11-17'], null);
      await f.ines.client
        .put('/api/app/company/holiday-calendar')
        .send({ calendarId, from: '2026-11-12' })
        .expect(200);
      expect(
        await t.prisma.outboxEvent.findFirstOrThrow({ where: { type: 'holidays.changed' } }),
      ).toMatchObject({ companyId: f.companyId, payload: { from: '2026-11-12', to: null } });
      await t.flushOutbox();
      expect(await minutesOf(early.id)).toBe(960);
      expect(await minutesOf(late.id)).toBe(480);
    });

    it('stays inside the company', async () => {
      const other = await fernhill(t);
      const calendarId = await chooseCalendar(t, other.companyId, ['2026-01-01']);
      const { id } = await approved(f.petra, f.hana, '2026-11-09', '2026-11-11');
      const holiday = { day: '2026-11-10', name: 'Theirs' };
      await other.ines.client.post(holidays(calendarId)).send(holiday).expect(201);
      await t.flushOutbox();
      expect(await minutesOf(id)).toBe(960);
    });

    it('lets a request cost nothing, and ends it without an entry', async () => {
      const calendarId = await chooseCalendar(t, f.companyId, ['2026-01-01']);
      const { id } = await asked(f.petra, '2026-11-10', '2026-11-11');
      const holiday = { day: '2026-11-10', name: 'New' };
      await f.ines.client.post(holidays(calendarId)).send(holiday).expect(201);
      await t.flushOutbox();
      expect(await minutesOf(id)).toBe(0);
      await decide(f.hana, await stepFor(f.hana)).expect(204);
      await t.flushOutbox();
      expect(await ledger()).toEqual([
        'annual adjustment 4800',
        'annual hold -480',
        'annual release 480',
      ]);
    });
  });

  it('is counted again when the hours change', async () => {
    const { id } = await approved(f.petra, f.hana, '2026-11-09', '2026-11-13');
    const job = await t.prisma.jobAssignment.findFirstOrThrow({
      where: { employeeId: f.petra.employee.id },
    });
    await f.sol.client
      .post(`/api/app/employees/${f.petra.employee.id}/job-changes`)
      .send({
        effectiveFrom: '2026-11-11',
        effectiveTo: null,
        departmentId: job.departmentId,
        positionId: job.positionId,
        employmentType: job.employmentType,
        weeklyMinutes: 1_200,
      })
      .expect(200);
    await t.flushOutbox();
    // Two days of eight hours and two of four.
    expect(await minutesOf(id)).toBe(1_440);
    expect(await ledger()).toContain('annual release 480');
  });

  it('does not tell a manager that someone is going to leave', async () => {
    const { id } = await approved(f.petra, f.hana, '2026-11-09', '2026-11-13');
    await asked(f.petra, '2026-11-16', '2026-11-18');
    const { id: employeeId } = f.petra.employee;
    const seenBy = async ({ client }: Person) => {
      const request = await client.get(`/api/app/leave-requests/${id}`).expect(200);
      const list = await client.get('/api/app/leave-requests?box=team').expect(200);
      const balances = await client.get(`/api/app/employees/${employeeId}/leave-balances`);
      return [request.body, list.body.items[1], { minutes: balances.body.items[0].pendingMinutes }];
    };
    const minutes = (seen: { minutes?: number }[]) => seen.map((item) => item.minutes);
    const before = await seenBy(f.hana);
    expect(minutes(before)).toEqual([undefined, undefined, undefined]);
    expect(minutes(await seenBy(f.sol))).toEqual([1_920, 1_920, 960]);

    await f.sol.client
      .post(`/api/app/employees/${employeeId}/termination`)
      .send({ endDate: '2026-11-11', reason: 'resigned' })
      .expect(200);
    await t.flushOutbox();
    expect(await seenBy(f.hana)).toEqual(before);
    expect(minutes(await seenBy(f.sol))).toEqual([960, 960, 0]);
  });

  it('stops at the last day of someone who leaves, and comes back when they stay', async () => {
    const { id } = await approved(f.petra, f.hana, '2026-11-09', '2026-11-13');
    const url = `/api/app/employees/${f.petra.employee.id}/termination`;
    await f.sol.client.post(url).send({ endDate: '2026-11-11', reason: 'resigned' }).expect(200);
    // Payroll does not have to wait until the balance is right.
    const days = await leaveOf([f.petra], '2026-11-01', '2026-12-01');
    expect(days.map(({ day }) => day)).toEqual(['2026-11-09', '2026-11-10']);
    await t.flushOutbox();
    expect(await minutesOf(id)).toBe(960);

    await f.sol.client.delete(url).expect(200);
    await t.flushOutbox();
    expect(await minutesOf(id)).toBe(1_920);
    expect(await ledger()).toEqual([
      'annual adjustment 4800',
      'annual hold -1920',
      'annual release 1920',
      'annual release 960',
      'annual use -1920',
      'annual use -960',
    ]);
  });
});
