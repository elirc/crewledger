import type { AssignedRole, Employee } from '@crewledger/db';
import { toDate } from '@crewledger/dates';
import { startApp, type TestApp } from '../app';

describe('employee profile', () => {
  let t: TestApp;
  let companyId: string;
  let warehouse: { id: string };
  let hana: Employee;
  let petra: Employee;

  beforeAll(async () => {
    t = await startApp();
  });
  afterAll(() => t.stop());

  // Petra works for Hana in the warehouse.
  beforeEach(async () => {
    await t.reset();
    companyId = (await t.make.company()).id;
    warehouse = await t.make.department(companyId, { name: 'Warehouse' });
    const job = {
      departmentId: warehouse.id,
      positionId: (await t.make.position(companyId, 'Picker')).id,
    };
    hana = await t.make.employee(companyId, { ...job, firstName: 'Hana', lastName: 'Brook' });
    petra = await t.make.employee(companyId, {
      ...job,
      firstName: 'Petra',
      lastName: 'Vance',
      managerId: hana.id,
      annualSalaryMinor: 3_350_000,
    });
    await t.prisma.employee.update({
      where: { id: petra.id },
      data: {
        phone: '555 0100',
        personalEmail: 'petra@home.example',
        address: '1 Test Lane',
        birthDate: toDate('1990-04-02'),
        nationalId: 'FAKE-ID-00001234',
      },
    });
  });

  const url = () => `/api/app/employees/${petra.id}`;
  const own = '/api/app/me/contact';
  const signIn = async (employee: Employee) => t.as(await t.make.user(companyId, { employee }));
  const withRole = async (role: AssignedRole, ...hrDepartmentIds: string[]) =>
    t.as(await t.make.user(companyId, { roles: [role], hrDepartmentIds }));

  it('shows a colleague the public part and nothing private, not even as null', async () => {
    const other = await t.make.employee(companyId);
    const res = await (await signIn(other)).get(url()).expect(200);
    expect(res.body).toEqual({
      id: petra.id,
      number: petra.number,
      firstName: 'Petra',
      lastName: 'Vance',
      workEmail: petra.workEmail,
      status: 'active',
      positionTitle: 'Picker',
      departmentName: 'Warehouse',
      startDate: '2024-01-01',
      manager: { id: hana.id, name: 'Hana Brook' },
      isSelf: false,
      canUpdateContact: false,
    });
  });

  it('keeps the private part from a manager', async () => {
    const res = await (await signIn(hana)).get(url()).expect(200);
    expect(res.body).not.toHaveProperty('private');
  });

  it('shows people everything private about themselves, and no pay', async () => {
    const res = await (await signIn(petra)).get(url()).expect(200);
    expect(res.body.private).toEqual({
      phone: '555 0100',
      personalEmail: 'petra@home.example',
      address: '1 Test Lane',
      birthDate: '1990-04-02',
      nationalId: 'FAKE-ID-00001234',
      endDate: null,
    });
    expect(res.body).toMatchObject({ isSelf: true, canUpdateContact: true });
    expect(res.text).not.toContain('3350000');
  });

  it.each([
    ['payroll_admin', 'FAKE-ID-00001234'],
    ['company_admin', '************1234'],
    ['hr_partner', '************1234'],
  ] as const)('shows a %s the national ID as %s', async (role, expected) => {
    const client = await withRole(role, ...(role === 'hr_partner' ? [warehouse.id] : []));
    const res = await client.get(url()).expect(200);
    expect(res.body.private.nationalId).toBe(expected);
  });

  it('keeps the private part from an HR partner of another department', async () => {
    const elsewhere = await t.make.department(companyId);
    const partner = await withRole('hr_partner', elsewhere.id);
    const res = await partner.get(url()).expect(200);
    expect(res.body).not.toHaveProperty('private');
    await partner.patch(url()).send({ phone: null }).expect(403);
  });

  it('shows the last job and manager of someone who left', async () => {
    const gone = await t.make.employee(companyId, {
      departmentId: warehouse.id,
      managerId: hana.id,
      endDate: '2025-03-01',
    });
    const res = await (await signIn(hana)).get(`/api/app/employees/${gone.id}`).expect(200);
    expect(res.body).toMatchObject({
      status: 'left',
      departmentName: 'Warehouse',
      manager: { name: 'Hana Brook' },
    });
  });

  it('does not exist for another company', async () => {
    const other = (await t.make.company()).id;
    const stranger = await t.as(await t.make.user(other, { roles: ['company_admin'] }));
    await stranger.get(url()).expect(404);
    await stranger.patch(url()).send({ phone: null }).expect(404);
  });

  it('asks guests to sign in', async () => {
    await t.http().get(url()).expect(401);
    await t.http().patch(own).send({ phone: null }).expect(401);
  });

  describe('contact details', () => {
    it('are changed by HR, one field at a time', async () => {
      const partner = await withRole('hr_partner', warehouse.id);
      const res = await partner.patch(url()).send({ phone: '+1 555 0199' }).expect(200);
      expect(res.body.private).toMatchObject({
        phone: '+1 555 0199',
        personalEmail: 'petra@home.example',
        address: '1 Test Lane',
      });
    });

    it('are changed by the person themself, and only their own', async () => {
      const client = await signIn(petra);
      const res = await client.patch(own).send({ address: ' 2 Test Lane ', phone: null });
      expect(res.status).toBe(200);
      expect(res.body.private).toMatchObject({ address: '2 Test Lane', phone: null });
      await client.patch(`/api/app/employees/${hana.id}`).send({ phone: null }).expect(403);
      // Their own record through the HR route needs the HR permission as well.
      await client.patch(url()).send({ phone: null }).expect(403);
    });

    it('are changed by HR for someone who left', async () => {
      const gone = await t.make.employee(companyId, {
        departmentId: warehouse.id,
        endDate: '2025-03-01',
      });
      const address = '3 Test Lane';
      await (await signIn(gone)).patch(own).send({ address }).expect(403);
      const partner = await withRole('hr_partner', warehouse.id);
      const res = await partner.patch(`/api/app/employees/${gone.id}`).send({ address });
      expect(res.body).toMatchObject({ status: 'left', private: { address } });
    });

    it('do not include anything else', async () => {
      const client = await signIn(petra);
      const bodies = [
        { lastName: 'Lindgren' },
        { nationalId: 'FAKE-ID-00009999' },
        { phone: 'call me' },
        { personalEmail: 'nowhere' },
        { address: ' ' },
        { workEmail: 'someone@test.example' },
        {},
      ];
      for (const body of bodies) await client.patch(own).send(body).expect(422);
    });

    it('are in the audit log with the names of the fields and not what is in them', async () => {
      const user = await t.make.user(companyId, { employee: petra });
      const client = await t.as(user);
      const change = { phone: '555 0100', address: '2 Test Lane', personalEmail: null };
      await client.patch(own).send(change).expect(200);
      // The same again changes nothing.
      await client.patch(own).send(change).expect(200);
      const partner = await withRole('hr_partner', warehouse.id);
      await partner.patch(url()).send({ phone: '555 0199' }).expect(200);

      const entries = await t.prisma.auditEntry.findMany({ orderBy: { id: 'asc' } });
      const updated = {
        companyId,
        action: 'employee.contact_updated',
        targetType: 'employee',
        targetId: petra.id,
      };
      expect(entries).toMatchObject([
        { ...updated, actorId: user.id, details: { fields: ['personalEmail', 'address'] } },
        { ...updated, details: { fields: ['phone'] } },
      ]);
    });

    it('need an employee record to be your own', async () => {
      const admin = await withRole('company_admin');
      await admin.patch(own).send({ phone: null }).expect(404);
    });
  });
});
