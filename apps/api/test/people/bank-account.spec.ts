import type { AssignedRole, Employee } from '@crewledger/db';
import { startApp, type TestApp } from '../app';

const first = { holder: 'Petra Vance', number: 'TEST-12345678' };

describe('a bank account', () => {
  let t: TestApp;
  let companyId: string;
  let petra: Employee;
  let own: Awaited<ReturnType<TestApp['as']>>;
  let payroll: typeof own;

  beforeAll(async () => {
    t = await startApp();
    // Two requests at the same time need a server that stays open between them.
    await t.app.listen(0);
  });
  afterAll(() => t.stop());
  beforeEach(async () => {
    await t.reset();
    companyId = (await t.make.company()).id;
    petra = await t.make.employee(companyId);
    own = await signIn(petra);
    payroll = await signIn(await t.make.employee(companyId), 'payroll_admin');
  });

  const signIn = async (employee: Employee, ...roles: AssignedRole[]) =>
    t.as(await t.make.user(employee.companyId, { employee, roles }));
  const url = (id = petra.id) => `/api/app/employees/${id}/bank-account`;
  const numbersInUse = async () => {
    const rows = await t.prisma.bankAccount.findMany({ where: { supersededAt: null } });
    return rows.map((row) => row.number);
  };

  it('shows the whole number to payroll admins, and the end of it to the person', async () => {
    expect((await own.get(url()).expect(200)).body).toEqual({ account: null });
    const masked = { account: { holder: 'Petra Vance', number: '*********5678' } };
    expect((await own.put(url()).send(first).expect(200)).body).toEqual(masked);
    expect((await own.get(url()).expect(200)).body).toEqual(masked);
    expect((await payroll.get(url()).expect(200)).body).toEqual({ account: first });
  });

  it('is in the audit log when somebody else has read the whole number', async () => {
    const lead = await t.make.employee(companyId);
    const ownAdmin = await signIn(lead, 'payroll_admin');
    await own.get(url()).expect(200);
    await payroll.get(url()).expect(200);
    await own.put(url()).send(first).expect(200);
    await own.get(url()).expect(200);
    await ownAdmin.put(url(lead.id)).send(first).expect(200);
    await ownAdmin.get(url(lead.id)).expect(200);
    await payroll.get(url()).expect(200);
    const reads = await t.prisma.auditEntry.findMany({ where: { action: 'bank_account.read' } });
    expect(reads).toMatchObject([{ companyId, targetId: petra.id, details: {} }]);
  });

  it('leaves the old one behind, and tells others without the number', async () => {
    await own.put(url()).send(first).expect(200);
    const second = { ...first, number: 'TEST-87654321' };
    await payroll.put(url()).send(second).expect(200);
    await payroll.put(url()).send(second).expect(200);
    expect(await numbersInUse()).toEqual([second.number]);
    const rows = await t.prisma.bankAccount.findMany({ orderBy: { id: 'asc' } });
    expect(rows.map((row) => row.number)).toEqual([first.number, second.number]);
    expect(rows[0]!.supersededAt).toEqual(rows[1]!.recordedAt);

    const entries = await t.prisma.auditEntry.findMany({ orderBy: { id: 'asc' } });
    expect(entries).toMatchObject([
      { companyId, action: 'bank_account.changed', targetId: petra.id },
      { companyId, action: 'bank_account.changed', targetId: petra.id },
    ]);
    expect(entries.map((entry) => entry.details)).toEqual([
      { fields: ['holder', 'number'] },
      { fields: ['number'] },
    ]);
    const events = await t.prisma.outboxEvent.findMany({ orderBy: { id: 'asc' } });
    expect(events.map(({ type, payload }) => [type, payload])).toEqual(
      rows.map(({ recordedBy }) => [
        'bank_account.changed',
        { employeeId: petra.id, changedBy: recordedBy },
      ]),
    );
  });

  it('is one, also when two are entered at the same time', async () => {
    await Promise.all(
      ['TEST-00000001', 'TEST-00000002'].map((number) =>
        own
          .put(url())
          .send({ ...first, number })
          .expect(200),
      ),
    );
    expect(await numbersInUse()).toHaveLength(1);
  });

  it('takes invented numbers only, and does not repeat another one in the answer', async () => {
    const refused = { ...first, number: 'ABCD-12345678' };
    const res = await own.put(url()).send(refused).expect(422);
    expect(res.body).toMatchObject({ code: 'validation_failed', errors: [{ path: 'number' }] });
    expect(JSON.stringify(res.body)).not.toContain(refused.number);
    await own
      .put(url())
      .send({ ...first, holder: 'Petra\nVance' })
      .expect(422);

    const { id: employeeId } = petra;
    const recorded = { recordedAt: new Date(), recordedBy: employeeId };
    const data = { companyId, employeeId, ...refused, ...recorded };
    await expect(t.prisma.bankAccount.create({ data })).rejects.toThrow(/bank_accounts_number/);
  });

  it('is not for anybody else', async () => {
    await own.put(url()).send(first).expect(200);
    const hana = await t.make.employee(companyId);
    await t.prisma.managerAssignment.create({
      data: {
        companyId,
        employeeId: petra.id,
        managerId: hana.id,
        effectiveFrom: new Date('2024-01-01'),
      },
    });
    const others = await signIn(hana, 'company_admin', 'hr_partner');
    await others.get(url()).expect(403);
    await others.put(url()).send(first).expect(403);
    const gone = await t.make.employee(companyId, { endDate: '2025-01-01' });
    await (await signIn(gone)).get(url(gone.id)).expect(403);

    const stranger = await signIn(
      await t.make.employee((await t.make.company()).id),
      'payroll_admin',
    );
    await stranger.get(url()).expect(404);
    await stranger.put(url()).send(first).expect(404);
    expect(await numbersInUse()).toEqual([first.number]);
  });
});
