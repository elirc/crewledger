import { toDate } from '@crewledger/dates';
import type { Employee } from '@crewledger/db';
import type { Permission } from '@crewledger/permissions';
import { AccessService } from '../../src/platform/access.service';
import type { UserActor } from '../../src/platform/actor';
import { startApp, type TestApp } from '../app';

const today = '2026-09-22';

describe('AccessService', () => {
  let t: TestApp;
  let access: AccessService;
  let companyId: string;
  let ops: { id: string };
  let depot: { id: string };
  let people: Record<'chief' | 'manager' | 'lead' | 'worker' | 'peer', Employee>;

  beforeAll(async () => {
    t = await startApp();
    access = t.app.get(AccessService);
  });
  afterAll(() => t.stop());

  // chief > manager > lead > worker, and peer reports to the chief from another department.
  beforeEach(async () => {
    await t.reset();
    companyId = (await t.make.company()).id;
    ops = await t.make.department(companyId);
    depot = await t.make.department(companyId, { parentId: ops.id });
    const chief = await t.make.employee(companyId);
    const manager = await t.make.employee(companyId, { managerId: chief.id, departmentId: ops.id });
    const lead = await t.make.employee(companyId, { managerId: manager.id, departmentId: ops.id });
    const worker = await t.make.employee(companyId, { managerId: lead.id, departmentId: depot.id });
    const peer = await t.make.employee(companyId, { managerId: chief.id });
    people = { chief, manager, lead, worker, peer };
  });

  const actor = (over: Partial<UserActor>): UserActor => ({
    type: 'user',
    userId: '0197a5b0-0000-7000-8000-000000000001',
    sessionId: '0197a5b0-0000-7000-8000-000000000002',
    companyId,
    roles: [],
    today,
    ...over,
  });
  const visible = async (who: UserActor, permission: Permission) => {
    const rows = await t.prisma.employee.findMany({
      where: await access.employeeFilter(who, permission),
      select: { id: true },
    });
    const names = Object.entries(people).filter(([, p]) => rows.some((r) => r.id === p.id));
    return names.map(([name]) => name);
  };

  it('shows a manager the pay of direct and indirect reports, and their own as an employee', async () => {
    const manager = { employeeId: people.manager.id };
    expect(await visible(actor({ ...manager, roles: ['manager'] }), 'compensation.read')).toEqual([
      'lead',
      'worker',
    ]);
    expect(
      await visible(actor({ ...manager, roles: ['employee', 'manager'] }), 'compensation.read'),
    ).toEqual(['manager', 'lead', 'worker']);
  });

  it('follows the reporting line of today, not of the past', async () => {
    await t.prisma.managerAssignment.updateMany({
      where: { employeeId: people.lead.id },
      data: { effectiveTo: toDate(today) },
    });
    const manager = actor({ employeeId: people.manager.id, roles: ['manager'] });
    expect(await visible(manager, 'compensation.read')).toEqual([]);
  });

  it('ignores history that was corrected', async () => {
    const link = { companyId, employeeId: people.peer.id };
    await t.prisma.managerAssignment.create({
      data: {
        ...link,
        managerId: people.manager.id,
        effectiveFrom: toDate('2024-01-01'),
        supersededAt: new Date(),
      },
    });
    const manager = actor({ employeeId: people.manager.id, roles: ['manager'] });
    expect(await visible(manager, 'compensation.read')).toEqual(['lead', 'worker']);
  });

  it('survives two people who manage each other', async () => {
    await t.prisma.managerAssignment.create({
      data: {
        companyId,
        employeeId: people.chief.id,
        managerId: people.worker.id,
        effectiveFrom: toDate('2024-01-01'),
      },
    });
    const chief = actor({ employeeId: people.chief.id, roles: ['manager'] });
    expect(await visible(chief, 'compensation.read')).toEqual([
      'manager',
      'lead',
      'worker',
      'peer',
    ]);
  });

  it('gives an HR partner the assigned departments and those below', async () => {
    const hr = await t.make.user(companyId, { roles: ['hr_partner'], hrDepartmentIds: [ops.id] });
    const partner = actor({ userId: hr.id, roles: ['hr_partner'] });
    expect(await visible(partner, 'compensation.read')).toEqual(['manager', 'lead', 'worker']);
  });

  it('keeps an HR partner in charge of leavers and future starters, but not of themself', async () => {
    const link = { departmentId: ops.id };
    const leaver = await t.make.employee(companyId, { ...link, endDate: '2026-03-01' });
    const starter = await t.make.employee(companyId, { ...link, startDate: '2026-11-02' });
    const self = await t.make.employee(companyId, link);
    const hr = await t.make.user(companyId, {
      employee: self,
      roles: ['hr_partner'],
      hrDepartmentIds: [ops.id],
    });
    const partner = actor({ userId: hr.id, employeeId: self.id, roles: ['hr_partner'] });
    expect(await access.can(partner, 'compensation.read', leaver.id)).toBe(true);
    expect(await access.can(partner, 'compensation.read', starter.id)).toBe(true);
    expect(await access.can(partner, 'compensation.read', self.id)).toBe(false);
  });

  it('gives an HR partner without departments nobody', async () => {
    expect(await visible(actor({ roles: ['hr_partner'] }), 'compensation.read')).toEqual([]);
  });

  it('gives a payroll admin the whole company and a company admin no pay at all', async () => {
    expect(await visible(actor({ roles: ['payroll_admin'] }), 'compensation.read')).toHaveLength(5);
    expect(await visible(actor({ roles: ['company_admin'] }), 'compensation.read')).toEqual([]);
  });

  it('answers 403 for a colleague and 404 for someone in another company', async () => {
    const worker = actor({ employeeId: people.worker.id, roles: ['employee'] });
    await expect(access.assert(worker, 'compensation.read', people.lead.id)).rejects.toMatchObject({
      status: 403,
    });

    const stranger = await t.make.employee((await t.make.company()).id);
    const payroll = actor({ roles: ['payroll_admin'] });
    await expect(access.assert(payroll, 'compensation.read', stranger.id)).rejects.toMatchObject({
      status: 404,
    });
  });
});
