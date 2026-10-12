import type { Employee } from '@crewledger/db';
import { DirectoryService } from '../../src/platform/directory.service';
import { startApp, type TestApp } from '../app';

const today = '2026-10-13';

describe('directory', () => {
  let t: TestApp;
  let directory: DirectoryService;
  let companyId: string;

  beforeAll(async () => {
    t = await startApp();
    directory = t.app.get(DirectoryService);
  });
  afterAll(() => t.stop());
  beforeEach(async () => {
    await t.reset();
    companyId = (await t.make.company()).id;
  });

  type Options = NonNullable<Parameters<TestApp['make']['employee']>[1]>;
  const person = (firstName: string, options: Options = {}) =>
    t.make.employee(companyId, { firstName, ...options });
  const withAccount = async (firstName: string, options: Options = {}) => {
    const employee = await person(firstName, options);
    return { employee, user: await t.make.user(companyId, { employee }) };
  };

  describe('the line above someone', () => {
    const above = async (employee: Employee, company = companyId) => {
      const line = await directory.lineAbove(t.prisma, company, employee.id, today);
      const people = await t.prisma.employee.findMany();
      return line.map(({ employeeId, level }) => [
        people.find((p) => p.id === employeeId)!.firstName,
        level,
      ]);
    };

    it('starts with their own manager and ends at the top', async () => {
      const marta = await withAccount('Marta');
      const owen = await withAccount('Owen', { managerId: marta.employee.id });
      const hana = await withAccount('Hana', { managerId: owen.employee.id });
      const petra = await person('Petra', { managerId: hana.employee.id });
      expect(await above(petra)).toEqual([
        ['Hana', 1],
        ['Owen', 2],
        ['Marta', 3],
      ]);
      expect(await above(marta.employee)).toEqual([]);
      expect(await above(petra, (await t.make.company()).id)).toEqual([]);
    });

    it('leaves out managers who cannot sign in, and keeps the levels of the others', async () => {
      const marta = await withAccount('Marta');
      const owen = await person('Owen', { managerId: marta.employee.id });
      const hana = await withAccount('Hana', { managerId: owen.id });
      const petra = await person('Petra', { managerId: hana.employee.id });
      await t.prisma.user.update({ where: { id: hana.user.id }, data: { disabledAt: new Date() } });
      expect(await above(petra)).toEqual([['Marta', 3]]);
    });

    it('goes on past a manager who has left', async () => {
      const marta = await withAccount('Marta');
      const hana = await withAccount('Hana', { managerId: marta.employee.id, endDate: today });
      const petra = await person('Petra', { managerId: hana.employee.id });
      expect(await above(petra)).toEqual([['Marta', 2]]);
    });

    it('is the first or the last one for people who are not employed today', async () => {
      const hana = await withAccount('Hana');
      const options = { managerId: hana.employee.id };
      const left = await person('Luis', { ...options, endDate: today });
      const joins = await person('Nina', { ...options, startDate: '2026-11-02' });
      expect(await above(left)).toEqual([['Hana', 1]]);
      expect(await above(joins)).toEqual([['Hana', 1]]);
    });

    it('uses the manager of the day, and ends when managers form a circle', async () => {
      const hana = await withAccount('Hana');
      const dele = await withAccount('Dele', { managerId: hana.employee.id });
      const link = { companyId, employeeId: hana.employee.id, managerId: dele.employee.id };
      await t.prisma.managerAssignment.create({
        data: { ...link, effectiveFrom: new Date(`${today}T00:00:00Z`) },
      });
      expect(await above(hana.employee)).toEqual([['Dele', 1]]);
      const yesterday = await directory.lineAbove(
        t.prisma,
        companyId,
        hana.employee.id,
        '2026-10-12',
      );
      expect(yesterday).toEqual([]);
    });
  });

  describe('the HR partners of someone', () => {
    const partner = async (hrDepartmentIds: string[], roles = ['hr_partner' as const]) =>
      (await t.make.user(companyId, { roles, hrDepartmentIds })).id;
    const partnersOf = async (employee: Employee) =>
      (await directory.hrPartnersOf(t.prisma, companyId, employee.id, today)).map((p) => p.userId);

    it('look after their department or one above it', async () => {
      const ops = await t.make.department(companyId);
      const warehouse = await t.make.department(companyId, { parentId: ops.id });
      const cold = await t.make.department(companyId, { parentId: warehouse.id });
      const finance = await t.make.department(companyId);
      const near = await partner([warehouse.id]);
      const far = await partner([ops.id, warehouse.id]);
      await partner([cold.id]);
      await partner([finance.id]);
      const petra = await person('Petra', { departmentId: warehouse.id });
      expect(await partnersOf(petra)).toEqual([near, far]);
    });

    it('still have the role and still work here', async () => {
      const ops = await t.make.department(companyId);
      const petra = await person('Petra', { departmentId: ops.id });
      await partner([ops.id], []);
      const employee = await person('Sol', { endDate: today });
      await t.make.user(companyId, { employee, roles: ['hr_partner'], hrDepartmentIds: [ops.id] });
      expect(await partnersOf(petra)).toEqual([]);
    });
  });

  it('knows who holds a role in one company', async () => {
    const roles = ['payroll_admin' as const];
    const outside = await t.make.user(companyId, { roles });
    const employee = await person('Greta', { endDate: '2026-10-14' });
    const lastDay = await t.make.user(companyId, { employee, roles });
    const later = await person('Yusuf', { startDate: '2026-10-14' });
    await t.make.user(companyId, { employee: later, roles });
    await t.make.user((await t.make.company()).id, { roles });
    await t.make.user(companyId, { roles: ['company_admin'] });

    expect(await directory.holdersOf(t.prisma, companyId, 'payroll_admin', today)).toEqual([
      { userId: outside.id, employeeId: null },
      { userId: lastDay.id, employeeId: employee.id },
    ]);
    const isUsable = (day: string) => directory.isUsable(t.prisma, companyId, lastDay.id, day);
    expect(await isUsable(today)).toBe(true);
    expect(await isUsable('2026-10-14')).toBe(false);
  });
});
