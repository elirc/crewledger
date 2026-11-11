import { toDate } from '@crewledger/dates';
import { hashPassword, type AssignedRole, type PrismaClient } from '../src';
import { seedBenefits } from './benefits';
import { seedHolidayCalendars } from './holidays';
import { seedLeave } from './leave';
import { seedPayroll } from './payroll';
import { seedTime } from './time';

/** Every demo account uses this. It is a local placeholder, not a secret. */
export const DEMO_PASSWORD = 'crewledger-demo';

interface Person {
  name: string;
  title: string;
  department: string;
  manager?: string;
  salary: number;
  roles?: AssignedRole[];
}

const departments = [
  { code: 'EXEC', name: 'Leadership' },
  { code: 'OPS', name: 'Operations' },
  { code: 'WARE', name: 'Warehouse', parent: 'OPS' },
  { code: 'DEL', name: 'Delivery', parent: 'OPS' },
  { code: 'PEOPLE', name: 'People and pay' },
];

const people: Person[] = [
  { name: 'Marta Lindgren', title: 'Managing director', department: 'EXEC', salary: 148_000 },
  {
    name: 'Owen Castellan',
    title: 'Head of operations',
    department: 'OPS',
    manager: 'Marta Lindgren',
    salary: 96_000,
  },
  {
    name: 'Hana Brook',
    title: 'Warehouse lead',
    department: 'WARE',
    manager: 'Owen Castellan',
    salary: 58_000,
  },
  {
    name: 'Petra Vance',
    title: 'Picker',
    department: 'WARE',
    manager: 'Hana Brook',
    salary: 33_500,
  },
  {
    name: 'Luis Amado',
    title: 'Picker',
    department: 'WARE',
    manager: 'Hana Brook',
    salary: 34_200,
  },
  {
    name: 'Dele Osei',
    title: 'Delivery lead',
    department: 'DEL',
    manager: 'Owen Castellan',
    salary: 55_000,
  },
  { name: 'Nina Farrow', title: 'Driver', department: 'DEL', manager: 'Dele Osei', salary: 36_800 },
  {
    name: 'Sol Marchetti',
    title: 'HR partner',
    department: 'PEOPLE',
    manager: 'Marta Lindgren',
    salary: 62_000,
    roles: ['hr_partner'],
  },
  {
    name: 'Yusuf Kerr',
    title: 'Payroll specialist',
    department: 'PEOPLE',
    manager: 'Marta Lindgren',
    salary: 60_500,
    roles: ['payroll_admin'],
  },
  {
    name: 'Greta Holm',
    title: 'Payroll lead',
    department: 'PEOPLE',
    manager: 'Marta Lindgren',
    salary: 71_000,
    roles: ['payroll_admin'],
  },
  {
    name: 'Ines Duval',
    title: 'Office manager',
    department: 'EXEC',
    manager: 'Marta Lindgren',
    salary: 49_000,
    roles: ['company_admin'],
  },
];

const emailOf = (name: string) => `${name.toLowerCase().replace(' ', '.')}@fernhill.example`;

/** One small company that you can read top to bottom, with an account for every role. */
export async function seedDemo(prisma: PrismaClient) {
  const passwordHash = await hashPassword(DEMO_PASSWORD);
  const company = await prisma.company.create({
    data: {
      slug: 'fernhill',
      name: 'Fernhill Foods',
      timeZone: 'America/Chicago',
      settings: { create: {} },
    },
  });
  const companyId = company.id;
  const calendars = await seedHolidayCalendars(prisma);
  await prisma.holidayCalendarChoice.create({
    data: { companyId, calendarId: calendars.norvale, effectiveFrom: toDate('2024-01-01') },
  });
  const effectiveFrom = toDate('2025-01-06');

  const departmentIds = new Map<string, string>();
  for (const { code, name, parent } of departments) {
    const row = await prisma.department.create({
      data: { companyId, code, name, parentId: parent && departmentIds.get(parent) },
    });
    departmentIds.set(code, row.id);
  }
  const positionIds = new Map<string, string>();
  for (const [index, title] of [...new Set(people.map((p) => p.title))].entries()) {
    const code = `P${String(index + 1).padStart(3, '0')}`;
    positionIds.set(title, (await prisma.position.create({ data: { companyId, code, title } })).id);
  }

  const employeeIds = new Map<string, string>();
  for (const [index, person] of people.entries()) {
    const [firstName, lastName] = person.name.split(' ') as [string, string];
    const n = String(index + 1).padStart(4, '0');
    const { id } = await prisma.employee.create({
      data: {
        companyId,
        number: `F${n}`,
        firstName,
        lastName,
        workEmail: emailOf(person.name),
        startDate: effectiveFrom,
        nationalId: `FAKE-ID-0000${n}`,
        birthDate: toDate(`19${70 + index * 2}-0${1 + (index % 9)}-15`),
        phone: `555 ${n}`,
        personalEmail: `${firstName.toLowerCase()}@home.example`,
        address: `${index + 1} Test Lane, Fernhill`,
      },
    });
    employeeIds.set(person.name, id);
    const link = { companyId, employeeId: id, effectiveFrom };
    await prisma.jobAssignment.create({
      data: {
        ...link,
        departmentId: departmentIds.get(person.department)!,
        positionId: positionIds.get(person.title)!,
      },
    });
    await prisma.compensationRecord.create({
      data: {
        ...link,
        payType: 'salaried',
        annualSalaryMinor: person.salary * 100,
        reason: 'Hired',
      },
    });
    if (person.manager) {
      await prisma.managerAssignment.create({
        data: { ...link, managerId: employeeIds.get(person.manager)! },
      });
    }
    await prisma.user.create({
      data: {
        companyId,
        employeeId: id,
        email: emailOf(person.name),
        displayName: person.name,
        passwordHash,
        roles: { create: (person.roles ?? []).map((role) => ({ role })) },
      },
    });
  }

  const partner = await prisma.user.findUniqueOrThrow({
    where: { email: emailOf('Sol Marchetti') },
  });
  await prisma.hrPartnerDepartment.create({
    data: { companyId, userId: partner.id, departmentId: departmentIds.get('OPS')! },
  });
  await seedLeave(prisma, companyId, partner.id);
  const payrollLead = await prisma.user.findUniqueOrThrow({
    where: { email: emailOf('Greta Holm') },
  });
  await seedPayroll(prisma, companyId, payrollLead.id);
  const onShifts = ['Petra Vance', 'Luis Amado', 'Nina Farrow'];
  await seedTime(
    prisma,
    companyId,
    company.timeZone,
    onShifts.map((name) => employeeIds.get(name)!),
  );
  await seedBenefits(prisma, companyId, [
    { employeeId: employeeIds.get('Hana Brook')!, codes: ['HEALTH', 'LIFE'] },
    { employeeId: employeeIds.get('Petra Vance')!, codes: ['HEALTH', 'GYM'] },
    { employeeId: employeeIds.get('Greta Holm')!, codes: ['GYM'] },
  ]);
  await prisma.ssoConnection.create({
    data: { companyId, issuer: 'https://login.fernhill.example', emailDomain: 'fernhill.example' },
  });
  await prisma.user.create({
    data: {
      email: 'support@crewledger.example',
      displayName: 'Platform support',
      passwordHash,
      roles: { create: { role: 'system_admin' } },
    },
  });
  console.log(`Seeded ${company.name} with ${people.length} people. Password: ${DEMO_PASSWORD}`);
}
