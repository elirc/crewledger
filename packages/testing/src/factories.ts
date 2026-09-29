import { createHash, randomBytes } from 'node:crypto';
import { toDate, type Day } from '@crewledger/dates';
import type { AssignedRole, Employee, Prisma, PrismaClient, User } from '@crewledger/db';

let counter = 0;
const next = () => (counter += 1);

/** The default first day of every factory-made record. Far enough back to be "already true". */
export const LONG_AGO: Day = '2024-01-01';

interface EmployeeOptions {
  firstName?: string;
  lastName?: string;
  startDate?: Day;
  endDate?: Day;
  departmentId?: string;
  positionId?: string;
  managerId?: string;
  annualSalaryMinor?: number;
  hourlyRateMinor?: number;
  overtimeEligible?: boolean;
}

/** Factories insert the smallest valid row. Override what the test is about. */
export function factories(prisma: PrismaClient) {
  const company = (data: Partial<Prisma.CompanyCreateInput> = {}) => {
    const n = next();
    return prisma.company.create({
      data: { slug: `company-${n}`, name: `Company ${n}`, settings: { create: {} }, ...data },
    });
  };

  const department = (companyId: string, data: { parentId?: string; name?: string } = {}) => {
    const n = next();
    return prisma.department.create({
      data: { companyId, code: `D${n}`, name: `Department ${n}`, ...data },
    });
  };

  const position = (companyId: string, title = 'Specialist') =>
    prisma.position.create({ data: { companyId, code: `P${next()}`, title } });

  /** An employee with a job, and with pay and a manager when you ask for them. */
  const employee = async (companyId: string, options: EmployeeOptions = {}): Promise<Employee> => {
    const n = next();
    const from = toDate(options.startDate ?? LONG_AGO);
    const to = options.endDate ? toDate(options.endDate) : null;
    const row = await prisma.employee.create({
      data: {
        companyId,
        number: `E${String(n).padStart(5, '0')}`,
        firstName: options.firstName ?? 'Test',
        lastName: options.lastName ?? `Person ${n}`,
        workEmail: `person${n}@test.example`,
        startDate: from,
        endDate: to,
      },
    });
    const link = { companyId, employeeId: row.id, effectiveFrom: from, effectiveTo: to };
    await prisma.jobAssignment.create({
      data: {
        ...link,
        departmentId: options.departmentId ?? (await department(companyId)).id,
        positionId: options.positionId ?? (await position(companyId)).id,
      },
    });
    if (options.managerId) {
      await prisma.managerAssignment.create({ data: { ...link, managerId: options.managerId } });
    }
    const { annualSalaryMinor, hourlyRateMinor, overtimeEligible = false } = options;
    if (annualSalaryMinor !== undefined || hourlyRateMinor !== undefined) {
      await prisma.compensationRecord.create({
        data: {
          ...link,
          payType: hourlyRateMinor === undefined ? 'salaried' : 'hourly',
          annualSalaryMinor,
          hourlyRateMinor,
          overtimeEligible,
        },
      });
    }
    return row;
  };

  /** Someone who can sign in. Pass an employee to link the two. */
  const user = (
    companyId: string | null,
    options: { employee?: Employee; roles?: AssignedRole[]; hrDepartmentIds?: string[] } = {},
  ) => {
    const n = next();
    return prisma.user.create({
      data: {
        companyId,
        employeeId: options.employee?.id,
        email: `user${n}@test.example`,
        displayName: options.employee
          ? `${options.employee.firstName} ${options.employee.lastName}`
          : `User ${n}`,
        roles: { create: (options.roles ?? []).map((role) => ({ role })) },
        hrDepartments: {
          create: (options.hrDepartmentIds ?? []).map((departmentId) => ({
            department: { connect: { id: departmentId } },
          })),
        },
      },
    });
  };

  /** Opens a session and returns the cookie header a browser would send. */
  const cookieFor = async (account: User) => {
    const token = randomBytes(32).toString('base64url');
    await prisma.session.create({
      data: {
        userId: account.id,
        tokenHash: createHash('sha256').update(token).digest('hex'),
        // Far away, so that a test may set the clock forward.
        expiresAt: new Date('2099-01-01T00:00:00Z'),
      },
    });
    return `cl_session=${token}`;
  };

  return { company, department, position, employee, user, cookieFor };
}
