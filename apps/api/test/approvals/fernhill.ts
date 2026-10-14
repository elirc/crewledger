import type { ApprovalPage, ApprovalBox } from '@crewledger/contracts';
import type { AssignedRole, Employee, User } from '@crewledger/db';
import { ApprovalsService, type NewApproval } from '../../src/modules/approvals';
import type { UserActor } from '../../src/platform/actor';
import { PrismaService } from '../../src/platform/prisma.service';
import { SessionMiddleware } from '../../src/platform/session';
import type { TestApp } from '../app';

type Client = Awaited<ReturnType<TestApp['as']>>;
export interface Person {
  employee: Employee;
  user: User;
  client: Client;
}

/** Marta > Owen > Hana > Petra, in the warehouse, and the people who look after them. */
export async function fernhill(t: TestApp) {
  const { id: companyId } = await t.make.company();
  const { id: departmentId } = await t.make.department(companyId);
  const { id: office } = await t.make.department(companyId);

  const person = async (
    firstName: string,
    manager?: Person,
    options: { roles?: AssignedRole[]; departmentId?: string; endDate?: string } = {},
  ): Promise<Person> => {
    const employee = await t.make.employee(companyId, {
      firstName,
      managerId: manager?.employee.id,
      departmentId: options.departmentId ?? departmentId,
      endDate: options.endDate,
    });
    const { roles } = options;
    const hrDepartmentIds = roles?.includes('hr_partner') ? [departmentId] : [];
    const user = await t.make.user(companyId, { employee, roles, hrDepartmentIds });
    return { employee, user, client: await t.as(user) };
  };

  const marta = await person('Marta', undefined, { departmentId: office });
  const owen = await person('Owen', marta);
  const hana = await person('Hana', owen);
  const petra = await person('Petra', hana);
  const sol = await person('Sol', marta, { departmentId: office, roles: ['hr_partner'] });
  const greta = await person('Greta', marta, { departmentId: office, roles: ['payroll_admin'] });
  const ines = await person('Ines', marta, { departmentId: office, roles: ['company_admin'] });
  return { companyId, person, marta, owen, hana, petra, sol, greta, ines };
}
export type Fernhill = Awaited<ReturnType<typeof fernhill>>;

export async function actorOf(t: TestApp, { user }: Pick<Person, 'user'>): Promise<UserActor> {
  const cookie = await t.make.cookieFor(user);
  const actor = await t.app.get(SessionMiddleware).resolve(cookie.split('=')[1]!);
  if (actor?.type !== 'user') throw new Error('not a user');
  return actor;
}

let subjects = 0;
export const newId = () => `0197a5b0-0000-7000-8000-${String((subjects += 1)).padStart(12, '0')}`;

/** Starts a chain the way another module would. Returns what identifies the subject. */
export async function ask(
  t: TestApp,
  from: Person,
  about: Person | undefined,
  input: Partial<NewApproval> = {},
) {
  const actor = await actorOf(t, from);
  const request: NewApproval = {
    subjectType: 'leave_request',
    subjectId: newId(),
    aboutEmployeeId: about?.employee.id,
    summary: 'Something to decide',
    link: '/somewhere',
    ...input,
  };
  await t.app
    .get(PrismaService)
    .transaction((tx) => t.app.get(ApprovalsService).start(tx, actor, request));
  return { subjectType: request.subjectType, subjectId: request.subjectId };
}

export async function boxOf(from: Person, box: ApprovalBox, query = '') {
  const res = await from.client.get(`/api/app/approvals?box=${box}${query}`).expect(200);
  return res.body as ApprovalPage;
}

/** The only step that waits for someone. */
export async function stepFor(person: Person): Promise<string> {
  const { items } = await boxOf(person, 'waiting');
  if (items.length !== 1) throw new Error(`${items.length} steps are waiting, not one`);
  return items[0]!.stepId!;
}

export const decide = (person: Person, stepId: string, body: object = { decision: 'approve' }) =>
  person.client.post(`/api/app/approvals/${stepId}/decide`).send(body);
