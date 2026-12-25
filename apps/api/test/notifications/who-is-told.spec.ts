import { addDays, toDate, todayIn } from '@crewledger/dates';
import type { AssignedRole } from '@crewledger/db';
import { ApprovalsService } from '../../src/modules/approvals';
import { startApp, type TestApp } from '../app';
import { ask, decide, fernhill, stepFor, type Fernhill, type Person } from '../approvals/fernhill';
import { deliver, flushWithEmails, happens, read, titlesOf, told } from './helpers';

/** The table in docs/permissions.md. Every line has someone who is told, and someone who is not. */
describe('who is told', () => {
  let t: TestApp;
  // Marta > Owen > Hana > Petra. Sol is the HR partner of the warehouse, where Owen, Hana and Petra
  // work. Greta is a payroll admin and Ines a company admin.
  let f: Fernhill;

  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(() => t.stop());
  beforeEach(async () => {
    await t.reset();
    f = await fernhill(t);
  });

  const today = todayIn('UTC');
  const standIn = (delegator: Person, delegate: Person, more: { subjectType?: string } = {}) =>
    t.prisma.approvalDelegation.create({
      data: {
        companyId: f.companyId,
        delegatorId: delegator.user.id,
        delegateId: delegate.user.id,
        // Wide enough for every time zone.
        effectiveFrom: toDate(addDays(today, -7)),
        effectiveTo: toDate(addDays(today, 7)),
        ...more,
      },
    });
  const leaves = ({ employee }: Person) =>
    t.prisma.employee.update({
      where: { id: employee.id },
      data: { endDate: toDate(addDays(today, -3)) },
    });

  describe('that a request waits', () => {
    const summary = 'Time off for Petra, 2026-11-23 to 2026-11-24';

    it('is the person who has to decide, and nobody else', async () => {
      await ask(t, f.petra, f.petra, { summary });
      await t.flushOutbox();
      expect(await told(t)).toEqual(['Hana']);
      const { items, unread } = await read(f.hana);
      expect(items).toEqual([
        {
          id: expect.any(String),
          kind: 'approval_requested',
          title: `To decide: ${summary}`,
          link: '/approvals',
          createdAt: expect.any(String),
          readAt: null,
        },
      ]);
      expect(unread).toBe(1);
      expect(await read(f.petra)).toEqual({ items: [], nextCursor: null, unread: 0 });
    });

    it('is the next one when the first has agreed', async () => {
      await ask(t, f.hana, f.petra, { subjectType: 'compensation_change' });
      await t.flushOutbox();
      expect(await told(t)).toEqual(['Sol']);
      await decide(f.sol, await stepFor(f.sol)).expect(204);
      await t.flushOutbox();
      expect(await told(t)).toEqual(['Greta', 'Sol']);
    });

    it('is also who stands in for them, with the name of the person', async () => {
      const dele = await f.person('Dele', f.owen);
      await standIn(f.hana, dele);
      await ask(t, f.petra, f.petra, { summary });
      await t.flushOutbox();
      expect(await titlesOf(f.hana)).toEqual([`To decide: ${summary}`]);
      const hana = f.hana.user.displayName;
      expect(await titlesOf(dele)).toEqual([`To decide for ${hana}: ${summary}`]);
    });

    it('is not a stand-in for something else, or whose time is over or yet to come', async () => {
      const [dele, luis, nina, zoe] = [
        await f.person('Dele', f.owen),
        await f.person('Luis', f.owen),
        await f.person('Nina', f.owen),
        await f.person('Zoe', f.owen),
      ];
      await standIn(f.hana, dele, { subjectType: 'timesheet' });
      const { id: ended } = await standIn(f.hana, luis);
      const { id: planned } = await standIn(f.hana, nina);
      const { id: revoked } = await standIn(f.hana, zoe);
      const change = (id: string, data: object) =>
        t.prisma.approvalDelegation.update({ where: { id }, data });
      await change(ended, { effectiveTo: toDate(addDays(today, -2)) });
      await change(planned, { effectiveFrom: toDate(addDays(today, 2)) });
      await change(revoked, { revokedAt: new Date() });
      await ask(t, f.petra, f.petra);
      await t.flushOutbox();
      expect(await told(t)).toEqual(['Hana']);
    });

    it('is not a stand-in who asked for it, or whom it is about', async () => {
      await standIn(f.sol, f.hana);
      await standIn(f.sol, f.petra);
      await ask(t, f.hana, f.petra, { subjectType: 'compensation_change' });
      await t.flushOutbox();
      expect(await told(t)).toEqual(['Sol']);
    });

    it('is not a stand-in who agreed already for someone else', async () => {
      await standIn(f.greta, f.sol);
      await ask(t, f.hana, f.petra, { subjectType: 'compensation_change' });
      await decide(f.sol, await stepFor(f.sol)).expect(204);
      await t.flushOutbox();
      // Two steps are meant to be two people, so he could not decide on the one of Greta.
      expect(await told(t)).toEqual(['Greta']);
    });

    it('is only a stand-in with the role, for a payroll run', async () => {
      const [yusuf, zoe] = [
        await f.person('Yusuf', f.marta, { roles: ['payroll_admin'] }),
        await f.person('Zoe', f.marta, { roles: ['payroll_admin'] }),
      ];
      await ask(t, yusuf, undefined, { subjectType: 'payroll_run' });
      const { assigneeId } = await t.prisma.approvalStep.findFirstOrThrow();
      const [asked, other] = assigneeId === zoe.user.id ? [zoe, f.greta] : [f.greta, zoe];
      await standIn(asked, f.hana);
      await standIn(asked, other);
      await t.flushOutbox();
      expect(await told(t)).toEqual(['Greta', 'Zoe']);
    });

    it('is nobody when it was decided or withdrawn before the worker got to it', async () => {
      await ask(t, f.petra, f.petra);
      await decide(f.hana, await stepFor(f.hana)).expect(204);
      const { subjectType, subjectId } = await ask(t, f.petra, f.petra);
      const approvals = t.app.get(ApprovalsService);
      await approvals.cancel(t.prisma, f.companyId, subjectType, subjectId);
      await t.flushOutbox();
      expect(await told(t, 'approval_requested')).toEqual([]);
    });

    it('is not the person who had it before it went to someone else', async () => {
      await ask(t, f.petra, f.petra);
      await t.prisma.approvalStep.updateMany({ data: { assigneeId: f.owen.user.id } });
      await t.flushOutbox();
      expect(await told(t)).toEqual([]);
    });
  });

  describe('what came out', () => {
    it('is the person who asked, without the comment', async () => {
      const summary = 'Time off for Petra, 2026-11-23 to 2026-11-24';
      await ask(t, f.petra, f.petra, { summary });
      const body = { decision: 'reject', comment: 'Too expensive at this time of the year' };
      await decide(f.hana, await stepFor(f.hana), body).expect(204);
      await ask(t, f.petra, f.petra, { summary });
      await decide(f.hana, await stepFor(f.hana)).expect(204);
      await flushWithEmails(t);
      expect(await told(t)).toEqual(['Petra', 'Petra']);
      expect(await titlesOf(f.petra)).toEqual([`Approved: ${summary}`, `Rejected: ${summary}`]);
      const { items } = await read(f.petra);
      expect(items[0]).toMatchObject({ kind: 'approval_completed', link: '/approvals/sent' });
      expect(JSON.stringify([items, t.emails])).not.toContain('expensive');
    });

    it('is not somebody whose pay changes, and the others do not get a name', async () => {
      const summary = 'Pay change for Petra Vance';
      await ask(t, f.hana, f.petra, { subjectType: 'compensation_change', summary });
      await t.flushOutbox();
      await decide(f.sol, await stepFor(f.sol)).expect(204);
      await t.flushOutbox();
      await decide(f.greta, await stepFor(f.greta)).expect(204);
      await flushWithEmails(t);
      expect(await told(t)).toEqual(['Greta', 'Hana', 'Sol']);
      expect(await titlesOf(f.sol)).toEqual(['To decide: a pay change']);
      expect(await titlesOf(f.hana)).toEqual(['Approved: a pay change']);
      const rows = await t.prisma.notification.findMany();
      expect(t.emails).toHaveLength(3);
      expect(JSON.stringify([rows, t.emails])).not.toContain('Petra');
    });
  });

  describe('that someone was hired', () => {
    const firstDay = addDays(today, 30);
    const hire = async (more: object = {}) => {
      const { departmentId } = await t.prisma.hrPartnerDepartment.findFirstOrThrow();
      const { id: positionId } = await t.make.position(f.companyId, 'Picker');
      const res = await f.ines.client
        .post('/api/app/employees')
        .send({
          firstName: 'Luis',
          lastName: 'Ferro',
          workEmail: 'luis@test.example',
          birthDate: null,
          nationalId: null,
          startDate: firstDay,
          job: { departmentId, positionId, employmentType: 'full_time', weeklyMinutes: 2_400 },
          managerId: f.hana.employee.id,
          compensation: { payType: 'salaried', amountMinor: 3_141_500, overtimeEligible: false },
          createAccount: true,
          ...more,
        })
        .expect(201);
      await flushWithEmails(t);
      return res.body.id as string;
    };

    it('are their manager and their HR partner, before anyone else knows', async () => {
      const id = await hire();
      expect(await told(t)).toEqual(['Hana', 'Sol']);
      const { items } = await read(f.hana);
      expect(items).toMatchObject([
        {
          kind: 'employee_hired',
          title: `New colleague: Luis Ferro, first day ${firstDay}`,
          link: `/people/${id}`,
        },
      ]);
      // They can both open it. A colleague cannot, so telling Petra would have been wrong.
      await f.hana.client.get(`/api/app/employees/${id}`).expect(200);
      await f.sol.client.get(`/api/app/employees/${id}`).expect(200);
      await f.petra.client.get(`/api/app/employees/${id}`).expect(403);
      expect(t.emails).toHaveLength(2);
      expect(JSON.stringify(t.emails)).not.toContain('3141500');
    });

    it('is the HR partner once, when they are the manager too', async () => {
      await hire({ managerId: f.sol.employee.id });
      expect(await told(t)).toEqual(['Sol']);
    });

    it('is nobody further up when there is no manager', async () => {
      await hire({ managerId: null });
      expect(await told(t)).toEqual(['Sol']);
    });
  });

  // HR has to talk to people first, see docs/permissions.md.
  it('that someone is going to leave is nobody', async () => {
    const url = `/api/app/employees/${f.petra.employee.id}/termination`;
    const body = { endDate: addDays(today, 30), reason: 'dismissed' };
    await f.ines.client.post(url).send(body).expect(200);
    await flushWithEmails(t);
    await f.ines.client.delete(url).expect(200);
    await flushWithEmails(t);
    expect(await told(t)).toEqual([]);
    expect(t.emails).toEqual([]);
  });

  describe('that someone got a role', () => {
    const grant = async (to: Person, roles: AssignedRole[], hrDepartmentIds: string[] = []) => {
      const res = await f.ines.client
        .put(`/api/app/users/${to.user.id}/roles`)
        .send({ roles, hrDepartmentIds, before: { roles: [], hrDepartmentIds: [] } });
      expect(res.status).toBe(200);
      await t.flushOutbox();
    };
    const name = ({ user }: Person) => user.displayName;

    it('are the payroll admins, when it is payroll admin', async () => {
      await grant(f.owen, ['payroll_admin']);
      expect(await titlesOf(f.greta)).toEqual([
        `${name(f.ines)} made ${name(f.owen)} a payroll admin`,
      ]);
      // Owen is one himself by now.
      expect(await told(t)).toEqual(['Greta', 'Owen']);
    });

    it('are the payroll admins, when it is HR partner', async () => {
      const { departmentId } = await t.prisma.hrPartnerDepartment.findFirstOrThrow();
      await grant(f.owen, ['hr_partner'], [departmentId]);
      expect((await read(f.greta)).items).toMatchObject([
        {
          kind: 'role_granted',
          title: `${name(f.ines)} let ${name(f.owen)} look after more people as an HR partner`,
          link: `/people/${f.owen.employee.id}`,
        },
      ]);
      expect(await told(t)).toEqual(['Greta']);
    });

    it('are the payroll admins also when it was taken back at once', async () => {
      const event = { userId: f.owen.user.id, grantedBy: f.ines.user.id } as const;
      await happens(t, f.companyId, 'user.role_granted', { ...event, role: 'payroll_admin' });
      expect(await told(t)).toEqual(['Greta']);
    });

    it('is nobody for a company admin, who does not see pay', async () => {
      await grant(f.owen, ['company_admin']);
      expect(await told(t)).toEqual([]);
    });
  });

  describe('that a bank account was changed', () => {
    const change = ({ client }: Person, of: Person, number = 'TEST-12345678') =>
      client
        .put(`/api/app/employees/${of.employee.id}/bank-account`)
        .send({ holder: 'Petra Vance', number })
        .expect(200);
    /** Sets when it happened, in a company where it is six hours earlier than in UTC. */
    const at = async (moment: string) => {
      await t.prisma.company.update({
        where: { id: f.companyId },
        data: { timeZone: 'America/Chicago' },
      });
      await t.prisma.outboxEvent.updateMany({
        where: { type: 'bank_account.changed', publishedAt: null },
        data: { createdAt: new Date(moment) },
      });
      await flushWithEmails(t);
    };
    const text = (when: string) =>
      `The bank account for your pay was changed on ${when}. ` +
      'If that was not you, tell payroll and HR at once';

    it('is that person, whoever did it, and nobody else', async () => {
      await change(f.greta, f.petra);
      await at('2026-11-24T02:05:00Z');
      await change(f.petra, f.petra, 'TEST-87654321');
      await at('2026-11-24T15:30:00Z');
      expect(await told(t)).toEqual(['Petra', 'Petra']);
      expect((await read(f.petra)).items).toMatchObject([
        { kind: 'bank_account_changed', title: text('2026-11-24 at 09:30'), link: null },
        { kind: 'bank_account_changed', title: text('2026-11-23 at 20:05'), link: null },
      ]);
      expect(t.emails.map(({ to }) => to)).toEqual([f.petra.user.email, f.petra.user.email]);
      expect(t.emails[0]!.subject).toBe(text('2026-11-23 at 20:05'));
    });

    it('does not say anything about the account', async () => {
      await change(f.greta, f.petra);
      await at('2026-11-24T02:05:00Z');
      const [email] = t.emails;
      const [row] = await t.prisma.notification.findMany();
      for (const words of [row!.title, email!.subject, email!.text]) {
        expect(words).not.toMatch(/TEST|1234|5678|Vance/);
      }
    });

    it('is also someone who has yet to start, whose account works already', async () => {
      await t.prisma.employee.update({
        where: { id: f.petra.employee.id },
        data: { startDate: toDate(addDays(today, 30)) },
      });
      await change(f.greta, f.petra);
      await flushWithEmails(t);
      expect(await told(t)).toEqual(['Petra']);
      expect(t.emails).toHaveLength(1);
    });

    it('is nobody when the person has left or has no account', async () => {
      await change(f.greta, f.petra);
      await leaves(f.petra);
      const employee = await t.make.employee(f.companyId);
      await change(f.greta, { ...f.petra, employee });
      await flushWithEmails(t);
      expect(await told(t)).toEqual([]);
      expect(t.emails).toEqual([]);
    });
  });

  it('that a payroll run is finalised are the payroll admins of that company', async () => {
    await fernhill(t);
    const runId = '0197a5b0-0000-7000-8000-00000000abcd';
    await happens(t, f.companyId, 'payroll.run_finalised', { runId });
    expect(await told(t)).toEqual(['Greta']);
    expect((await read(f.greta)).items).toMatchObject([
      { kind: 'payroll_run_finalised', title: 'A payroll run is finalised', link: null },
    ]);
  });

  it('is nobody who has left, whatever it is about', async () => {
    await ask(t, f.petra, f.petra);
    await decide(f.hana, await stepFor(f.hana)).expect(204);
    await leaves(f.petra);
    await leaves(f.greta);
    const event = { userId: f.owen.user.id, grantedBy: f.ines.user.id } as const;
    await happens(t, f.companyId, 'user.role_granted', { ...event, role: 'payroll_admin' });
    expect(await told(t)).toEqual([]);
  });

  it('is everyone once, however often the event arrives', async () => {
    await ask(t, f.petra, f.petra);
    await t.flushOutbox();
    await Promise.all([1, 2, 3].map(() => deliver(t, 'notifications', 'approval.requested')));
    expect(await told(t)).toEqual(['Hana']);
    await t.flushOutbox();
    expect(t.emails).toHaveLength(1);
  });
});
