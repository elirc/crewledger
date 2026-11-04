import type { LeaveBalances } from '@crewledger/contracts';
import { startApp, type TestApp } from '../app';
import { fernhill, type Fernhill, type Person } from '../approvals/fernhill';
import { addTypes, at, typeId } from './helpers';

describe('leave balances', () => {
  let t: TestApp;
  let f: Fernhill;
  let annual: string;

  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(() => t.stop());
  beforeEach(async () => {
    await t.reset();
    f = await fernhill(t);
    await addTypes(t, f.companyId);
    annual = await typeId(t, f.companyId, 'annual');
  });
  afterEach(() => jest.restoreAllMocks());

  const balances = (person: Person) => `/api/app/employees/${person.employee.id}/leave-balances`;
  const adjustments = (person: Person) =>
    `/api/app/employees/${person.employee.id}/leave-adjustments`;
  const change = (minutes = 480) => ({
    typeId: annual,
    minutes,
    reason: 'Moved from the old list',
  });
  const minutesOf = ({ items }: LeaveBalances) =>
    items.map(({ type, minutes }) => [type.name, minutes]);

  it('are the sum of the ledger, and zero for a type that someone never had', async () => {
    await f.sol.client.post(adjustments(f.petra)).send(change(3_000)).expect(201);
    const res = await f.sol.client.post(adjustments(f.petra)).send(change(-480)).expect(201);
    const expected = [
      ['Annual leave', 2_520],
      ['Sick leave', 0],
      ['Unpaid leave', 0],
    ];
    expect(minutesOf(res.body as LeaveBalances)).toEqual(expected);

    const own = await f.petra.client.get(balances(f.petra)).expect(200);
    expect(minutesOf(own.body as LeaveBalances)).toEqual(expected);
    expect(own.body.items[0]).toEqual({
      type: { id: annual, code: 'annual', name: 'Annual leave', paid: true },
      minutes: 2_520,
      pendingMinutes: 0,
    });
    // Nothing of it is for Hana.
    const others = await f.hana.client.get(balances(f.hana)).expect(200);
    expect(minutesOf(others.body as LeaveBalances)[0]).toEqual(['Annual leave', 0]);
  });

  it('can be read by the managers above, HR and payroll, and by nobody else', async () => {
    const colleague = await f.person('Luis', f.hana);
    for (const person of [f.hana, f.owen, f.marta, f.sol, f.greta]) {
      await person.client.get(balances(f.petra)).expect(200);
    }
    // A company admin sets the rules, and does not see who was ill.
    for (const person of [colleague, f.ines]) {
      await person.client.get(balances(f.petra)).expect(403);
    }
    await f.petra.client.get(balances(f.hana)).expect(403);
    // Marta is not in the department that Sol looks after.
    await f.sol.client.get(balances(f.marta)).expect(403);
    await t.http().get(balances(f.petra)).expect(401);

    const other = await fernhill(t);
    await other.greta.client.get(balances(f.petra)).expect(404);
  });

  it('are changed by HR, who has to say why', async () => {
    at(t, '2026-10-28T10:00:00Z');
    await f.sol.client.post(adjustments(f.petra)).send(change()).expect(201);
    expect(await t.prisma.leaveEntry.findMany({ include: { account: true } })).toMatchObject([
      {
        companyId: f.companyId,
        account: { employeeId: f.petra.employee.id, typeId: annual },
        kind: 'adjustment',
        minutes: 480,
        reason: 'Moved from the old list',
        createdBy: f.sol.user.id,
        createdAt: new Date('2026-10-28T10:00:00Z'),
      },
    ]);

    for (const body of [change(0), change(0.5), { ...change(), reason: ' ' }]) {
      const res = await f.sol.client.post(adjustments(f.petra)).send(body).expect(422);
      expect(res.body.code).toBe('validation_failed');
    }
    expect(await t.prisma.leaveEntry.count()).toBe(1);
  });

  it('leave no trace of the type or the amount in the audit log', async () => {
    await f.sol.client.post(adjustments(f.petra)).send(change()).expect(201);
    const entry = await t.prisma.leaveEntry.findFirstOrThrow();
    expect(await t.prisma.auditEntry.findMany()).toEqual([
      expect.objectContaining({
        companyId: f.companyId,
        actorId: f.sol.user.id,
        action: 'leave.adjusted',
        targetType: 'employee',
        targetId: f.petra.employee.id,
        details: { entryId: entry.id },
      }),
    ]);
  });

  it('are changed by nobody else, and by nobody for themselves', async () => {
    const partner = await f.person('Priya', f.owen, { roles: ['hr_partner'] });
    for (const person of [f.petra, f.hana, f.greta, f.ines]) {
      await person.client.post(adjustments(f.petra)).send(change()).expect(403);
    }
    await partner.client.post(adjustments(partner)).send(change()).expect(403);
    await f.sol.client.post(adjustments(f.marta)).send(change()).expect(403);

    const other = await fernhill(t);
    await other.sol.client.post(adjustments(f.petra)).send(change()).expect(404);
    // Someone in their own company, with a type of ours.
    await other.sol.client.post(adjustments(other.petra)).send(change()).expect(404);
    expect(await t.prisma.leaveEntry.count()).toBe(0);
  });
});
