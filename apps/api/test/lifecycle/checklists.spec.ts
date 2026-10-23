import type { ChecklistDetails } from '@crewledger/contracts';
import type { Day } from '@crewledger/dates';
import type { Employee } from '@crewledger/db';
import { Clock } from '../../src/platform/clock';
import { EventRegistry, Outbox, type DomainEvent } from '../../src/platform/events';
import { startApp, type TestApp } from '../app';
import { fernhill, type Fernhill, type Person } from '../approvals/fernhill';

const url = '/api/app/checklists';

describe('checklists', () => {
  let t: TestApp;
  // Hana manages Petra, and Owen manages Hana. Sol is the HR partner of their department, Greta
  // is a payroll admin and Ines a company admin.
  let f: Fernhill;

  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(() => t.stop());
  beforeEach(async () => {
    await t.reset();
    itIs('2026-10-22');
    f = await fernhill(t);
  });
  afterEach(() => jest.restoreAllMocks());

  type Client = Person['client'];
  const itIs = (day: Day) =>
    jest.spyOn(t.app.get(Clock), 'now').mockReturnValue(new Date(`${day}T15:00:00Z`));

  const read = async (client: Client, query: Record<string, string>) => {
    const res = await client.get(url).query(query).expect(200);
    return res.body.items as ChecklistDetails[];
  };
  const mine = ({ client }: Person) => read(client, { box: 'mine' });
  const ofOthers = ({ client }: Person) => read(client, { box: 'people' });
  const about = ({ id }: Pick<Employee, 'id'>) => `/api/app/employees/${id}/checklists`;

  /** Someone who worked here already gets the event of a hire. Returns their checklist. */
  const welcome = async (person: Person) => {
    const { id: employeeId, companyId } = person.employee;
    await t.app.get(Outbox).publish(t.prisma, companyId, 'employee.hired', { employeeId });
    await t.flushOutbox();
    return (await mine(person))[0]!;
  };

  /** A new colleague in the warehouse who is going to work for Hana. */
  const hire = async (startDate: Day) => {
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
        startDate,
        job: { departmentId, positionId, employmentType: 'full_time', weeklyMinutes: 2_400 },
        managerId: f.hana.employee.id,
        compensation: { payType: 'salaried', amountMinor: 3_000_000, overtimeEligible: false },
        createAccount: false,
      })
      .expect(201);
    await t.flushOutbox();
    return { id: res.body.id as string };
  };

  const termination = ({ employee }: Person) => `/api/app/employees/${employee.id}/termination`;
  const setLastDay = (person: Person, endDate: Day) =>
    f.ines.client.post(termination(person)).send({ endDate, reason: 'resigned' }).expect(200);
  const takeBack = (person: Person) => {
    itIs('2026-10-23');
    return f.ines.client.delete(termination(person)).expect(200);
  };

  /** Records that someone leaves, and returns their checklist. */
  const leave = async (person: Person, endDate: Day) => {
    await setLastDay(person, endDate);
    await t.flushOutbox();
    return (await mine(person))[0]!;
  };

  /**
   * Handles the newest event of a type. The worker can do that twice, and in another order than
   * the events happened.
   */
  const deliver = async (type: DomainEvent['type']) => {
    const event = await t.prisma.outboxEvent.findFirstOrThrow({
      where: { type },
      orderBy: { id: 'desc' },
    });
    const handlers = t.app.get(EventRegistry).scan().consumers.get('lifecycle')!;
    return handlers.get(type)!(event as unknown as DomainEvent);
  };

  const taskFor = (checklist: ChecklistDetails, assignee: string) =>
    checklist.tasks.find((task) => task.assignee === assignee)!;
  const act = (client: Client, id: string, action: 'complete' | 'reopen') =>
    client.post(`/api/app/checklist-tasks/${id}/${action}`);
  const recorded = () =>
    t.prisma.auditEntry.findMany({
      where: { targetType: 'checklist_task' },
      orderBy: { id: 'asc' },
    });

  describe('are made', () => {
    it('when someone is hired, with dates around their first day', async () => {
      const luis = await hire('2026-11-02');
      const res = await f.ines.client.get(about(luis)).expect(200);
      const [checklist, ...more] = res.body.items as ChecklistDetails[];
      expect(more).toEqual([]);
      expect(checklist).toMatchObject({
        kind: 'onboarding',
        employee: { id: luis.id, name: 'Luis Ferro' },
      });
      expect(checklist!.tasks.map((task) => [task.dueOn, task.assignee, task.title])).toEqual([
        ['2026-10-26', 'hr', 'File the signed contract'],
        ['2026-10-28', 'it', 'Create a work account and an email address'],
        ['2026-10-30', 'it', 'Create a laptop login'],
        ['2026-11-02', 'hr', 'Look at the ID and keep a copy'],
        ['2026-11-02', 'manager', 'Introduce them to the team'],
        ['2026-11-03', 'employee', 'Read the safety rules'],
        ['2026-11-05', 'employee', 'Check your contact details'],
        ['2026-12-02', 'manager', 'Talk about how the first month went'],
      ]);
    });

    it('when someone leaves, with dates around their last day', async () => {
      // The last day of work is 28 February, a Sunday. Due dates do not move for weekends.
      const checklist = await leave(f.petra, '2027-03-01');
      expect(checklist.kind).toBe('offboarding');
      expect(checklist.tasks.map((task) => [task.dueOn, task.assignee])).toEqual([
        ['2027-02-15', 'hr'],
        ['2027-02-19', 'hr'],
        ['2027-02-26', 'employee'],
        ['2027-02-28', 'employee'],
        ['2027-03-01', 'hr'],
        ['2027-03-01', 'it'],
        ['2027-03-15', 'hr'],
      ]);
    });

    it('once, also when the event arrives again or twice at the same time', async () => {
      await hire('2026-11-02');
      await t.prisma.checklistTask.deleteMany();
      await t.prisma.checklist.deleteMany();
      const again = () => deliver('employee.hired');
      await Promise.all([again(), again(), again()]);
      const [checklist] = await ofOthers(f.ines);
      await act(f.ines.client, checklist!.tasks[0]!.id, 'complete').expect(200);
      const before = await ofOthers(f.ines);

      await again();
      expect(await ofOthers(f.ines)).toEqual(before);
      expect(await t.prisma.checklist.count()).toBe(1);
      expect(await t.prisma.checklistTask.count()).toBe(8);
    });

    it('from the template of the company, as it was at that moment', async () => {
      const { companyId } = f;
      const tasks = [
        { title: 'Get a hard hat', assignee: 'employee', dayOffset: 0 },
        { title: 'Show the fire exits', assignee: 'manager', dayOffset: 2 },
      ];
      const template = await t.prisma.checklistTemplate.create({
        data: { companyId, kind: 'onboarding', tasks },
      });
      const checklist = await welcome(f.petra);
      await t.prisma.checklistTemplate.update({
        where: { id: template.id },
        data: { tasks: tasks.slice(1) },
      });
      expect(await mine(f.petra)).toEqual([checklist]);
      expect(checklist.tasks.map((task) => [task.title, task.dueOn])).toEqual([
        ['Get a hard hat', '2024-01-01'],
        ['Show the fire exits', '2024-01-03'],
      ]);

      // Leaving has a template of its own, and so has every other company.
      expect((await leave(f.petra, '2027-03-01')).tasks).toHaveLength(7);
      const other = await fernhill(t);
      expect((await welcome(other.petra)).tasks).toHaveLength(8);
    });
  });

  describe('go away', () => {
    it('when someone stays after all, but only the one about leaving', async () => {
      const onboarding = await welcome(f.petra);
      await leave(f.petra, '2027-03-01');
      await takeBack(f.petra);
      await t.flushOutbox();
      expect(await mine(f.petra)).toEqual([onboarding]);

      // The old event is tried again, and does not bring it back.
      await deliver('employee.terminated');
      expect(await mine(f.petra)).toEqual([onboarding]);
      expect(await t.prisma.checklistTask.count()).toBe(8);
    });

    it('and leave behind what was done, for whoever has to undo it', async () => {
      const checklist = await leave(f.petra, '2027-03-01');
      await act(f.sol.client, taskFor(checklist, 'it').id, 'complete').expect(200);
      await takeBack(f.petra);
      await t.flushOutbox();
      expect(await mine(f.petra)).toEqual([]);

      const res = await f.ines.client
        .get('/api/app/audit')
        .query({ action: 'checklist_task.completed' })
        .expect(200);
      expect(res.body.items).toMatchObject([
        {
          actor: { id: f.sol.user.id },
          details: {
            employeeId: f.petra.employee.id,
            kind: 'offboarding',
            title: 'Close the laptop login and the email address',
          },
        },
      ]);
    });

    it('also when both events are handled at the same time', async () => {
      await setLastDay(f.petra, '2027-03-01');
      await takeBack(f.petra);
      await Promise.all([deliver('employee.terminated'), deliver('employee.termination_undone')]);
      expect(await mine(f.petra)).toEqual([]);
    });

    it('for a new one when the last day moves, whichever event comes first', async () => {
      const first = await leave(f.petra, '2027-03-01');
      await takeBack(f.petra);
      itIs('2026-10-26');
      await setLastDay(f.petra, '2027-04-01');

      await deliver('employee.terminated');
      const [second] = await mine(f.petra);
      expect(second!.id).not.toBe(first.id);
      expect(taskFor(second!, 'it').dueOn).toBe('2027-04-01');

      await deliver('employee.termination_undone');
      expect(await mine(f.petra)).toEqual([second]);
    });
  });

  describe('can be read', () => {
    it('by the person, and by the people who look after them', async () => {
      const checklist = await welcome(f.petra);
      expect(await ofOthers(f.petra)).toEqual([]);
      for (const person of [f.hana, f.owen, f.sol, f.ines]) {
        expect(await mine(person)).toEqual([]);
        expect(await ofOthers(person)).toMatchObject([{ id: checklist.id }]);
        const res = await person.client.get(about(f.petra.employee)).expect(200);
        expect(res.body.items).toMatchObject([{ id: checklist.id }]);
      }
      const colleague = await f.person('Mo', f.hana);
      for (const person of [f.greta, colleague]) {
        expect(await mine(person)).toEqual([]);
        expect(await ofOthers(person)).toEqual([]);
        await person.client.get(about(f.petra.employee)).expect(403);
      }
    });

    it('not as your own when you have no employee record', async () => {
      await welcome(f.petra);
      const admin = await t.as(await t.make.user(f.companyId, { roles: ['company_admin'] }));
      expect(await read(admin, { box: 'mine' })).toEqual([]);
      expect(await read(admin, { box: 'people' })).toHaveLength(1);
    });

    // The reporting line starts on the first day, see docs/permissions.md.
    it('by HR before the first day, and by the manager from then on', async () => {
      await hire('2026-11-02');
      expect(await ofOthers(f.sol)).toHaveLength(1);
      expect(await ofOthers(f.hana)).toEqual([]);
      itIs('2026-11-02');
      expect(await read(await t.as(f.hana.user), { box: 'people' })).toHaveLength(1);
    });

    // Managers are not told that someone is going to leave, see docs/permissions.md.
    it('when they are about leaving, not by the managers', async () => {
      const checklist = await leave(f.petra, '2027-03-01');
      for (const person of [f.sol, f.ines]) {
        expect(await ofOthers(person)).toMatchObject([{ id: checklist.id }]);
        const res = await person.client.get(about(f.petra.employee)).expect(200);
        expect(res.body.items).toMatchObject([{ id: checklist.id }]);
      }
      for (const person of [f.hana, f.owen]) {
        expect(await ofOthers(person)).toEqual([]);
        const res = await person.client.get(about(f.petra.employee)).expect(200);
        expect(res.body).toEqual({ items: [] });
        for (const task of checklist.tasks) {
          await act(person.client, task.id, 'complete').expect(404);
          await act(person.client, task.id, 'reopen').expect(404);
        }
      }
      expect(await recorded()).toEqual([]);
    });

    it('by HR and not by the person once someone has left', async () => {
      const checklist = await leave(f.petra, '2026-11-01');
      itIs('2026-11-02');
      const petra = await t.as(f.petra.user);
      expect(await read(petra, { box: 'mine' })).toEqual([]);
      await act(petra, taskFor(checklist, 'employee').id, 'complete').expect(403);

      const sol = await t.as(f.sol.user);
      expect(await read(sol, { box: 'people' })).toMatchObject([{ id: checklist.id }]);
      await act(sol, taskFor(checklist, 'it').id, 'complete').expect(200);
    });

    it('not by another company or a guest', async () => {
      const checklist = await welcome(f.petra);
      const { id } = checklist.tasks[0]!;
      const other = await fernhill(t);
      for (const person of [other.ines, other.sol, other.petra]) {
        expect(await ofOthers(person)).toEqual([]);
        await person.client.get(about(f.petra.employee)).expect(404);
        await act(person.client, id, 'complete').expect(404);
        await act(person.client, id, 'reopen').expect(404);
      }
      await t.http().get(url).query({ box: 'mine' }).expect(401);
      await t.http().get(about(f.petra.employee)).expect(401);
      await t.http().post(`/api/app/checklist-tasks/${id}/complete`).expect(401);
    });

    it('in pages, newest first', async () => {
      const first = await welcome(f.petra);
      const second = await welcome(f.hana);
      const third = await welcome(f.owen);
      const get = (query: Record<string, string>) =>
        f.ines.client.get(url).query({ box: 'people', ...query });
      const page = await get({ limit: '2' }).expect(200);
      expect(page.body.items).toMatchObject([{ id: third.id }, { id: second.id }]);
      const rest = await get({ limit: '2', cursor: page.body.nextCursor as string }).expect(200);
      expect(rest.body).toMatchObject({ items: [{ id: first.id }], nextCursor: null });

      const elsewhere = await welcome((await fernhill(t)).petra);
      for (const cursor of [elsewhere.id, f.companyId]) {
        const res = await get({ cursor }).expect(422);
        expect(res.body.code).toBe('invalid_cursor');
      }
      await f.ines.client.get(url).expect(422);
      await get({ box: 'everyone' }).expect(422);
    });
  });

  describe('are ticked off', () => {
    // Everyone here may read the checklist. The columns are who has to do a task.
    it.each([
      ['petra', { employee: true, manager: false, hr: false, it: false }],
      ['hana', { employee: true, manager: true, hr: false, it: false }],
      ['owen', { employee: true, manager: true, hr: false, it: false }],
      ['sol', { employee: true, manager: true, hr: true, it: true }],
      ['ines', { employee: true, manager: true, hr: true, it: true }],
    ] as const)('by %s for %j', async (name, expected) => {
      const { id } = await welcome(f.petra);
      const { client } = f[name];
      const [checklist] = await read(client, { box: name === 'petra' ? 'mine' : 'people' });
      expect(checklist!.id).toBe(id);
      for (const [assignee, allowed] of Object.entries(expected)) {
        const task = taskFor(checklist!, assignee);
        expect([assignee, task.canUpdate]).toEqual([assignee, allowed]);
        for (const action of ['complete', 'reopen'] as const) {
          const res = await act(client, task.id, action);
          expect([assignee, action, res.status]).toEqual([assignee, action, allowed ? 200 : 403]);
          if (!allowed) expect(res.body.code).toBe('not_your_task');
        }
      }
    });

    it('not by payroll admins and colleagues', async () => {
      const checklist = await welcome(f.petra);
      const colleague = await f.person('Mo', f.hana);
      for (const { client } of [f.greta, colleague]) {
        for (const task of checklist.tasks) {
          const res = await act(client, task.id, 'complete').expect(403);
          expect(res.body.code).toBe('forbidden');
        }
      }
      expect(await t.prisma.checklistTask.count({ where: { completedAt: null } })).toBe(8);
      expect(await recorded()).toEqual([]);
    });

    it('for yourself only when the task is yours, also by a manager or an admin', async () => {
      for (const [person, helper] of [
        [f.hana, f.owen],
        [f.ines, await f.person('Yusuf', f.marta, { roles: ['company_admin'] })],
      ] as const) {
        const checklist = await welcome(person);
        await act(person.client, taskFor(checklist, 'employee').id, 'complete').expect(200);
        for (const assignee of ['manager', 'hr', 'it']) {
          const { id } = taskFor(checklist, assignee);
          const res = await act(person.client, id, 'complete').expect(403);
          expect(res.body.code).toBe('not_your_task');
        }
        await act(helper.client, taskFor(checklist, 'manager').id, 'complete').expect(200);
      }
    });

    it('by HR for the login of someone who leaves, and not by that person', async () => {
      const login = taskFor(await leave(f.petra, '2027-03-01'), 'it');
      expect(login.canUpdate).toBe(false);
      await act(f.petra.client, login.id, 'complete').expect(403);
      await act(f.sol.client, login.id, 'complete').expect(200);
    });

    it('once, and the first one counts', async () => {
      const checklist = await welcome(f.petra);
      const task = taskFor(checklist, 'employee');
      const res = await act(f.petra.client, task.id, 'complete').expect(200);
      const done = taskFor(res.body as ChecklistDetails, 'employee');
      expect(done).toEqual({
        ...task,
        completedAt: '2026-10-22T15:00:00.000Z',
        completedBy: { id: f.petra.user.id, name: f.petra.user.displayName },
      });

      const again = await act(f.hana.client, task.id, 'complete').expect(200);
      expect(taskFor(again.body as ChecklistDetails, 'employee')).toEqual(done);
      expect(await recorded()).toHaveLength(1);
    });

    it('and opened again, with a trace of both in the audit log', async () => {
      const checklist = await welcome(f.petra);
      const task = taskFor(checklist, 'employee');
      await act(f.petra.client, task.id, 'reopen').expect(200);
      expect(await recorded()).toEqual([]);

      await act(f.petra.client, task.id, 'complete').expect(200);
      const res = await act(f.hana.client, task.id, 'reopen').expect(200);
      expect(taskFor(res.body as ChecklistDetails, 'employee')).toEqual(task);

      const entry = {
        companyId: f.companyId,
        targetId: task.id,
        details: {
          employeeId: f.petra.employee.id,
          checklistId: checklist.id,
          kind: 'onboarding',
          title: task.title,
        },
      };
      expect(await recorded()).toMatchObject([
        { ...entry, action: 'checklist_task.completed', actorId: f.petra.user.id },
        { ...entry, action: 'checklist_task.reopened', actorId: f.hana.user.id },
      ]);
    });

    it('not when there is no such task', async () => {
      await act(f.ines.client, '0197a5b0-0000-7000-8000-000000000001', 'complete').expect(404);
      await act(f.ines.client, 'everything', 'complete').expect(422);
    });
  });
});
