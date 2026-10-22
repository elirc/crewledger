import { Injectable } from '@nestjs/common';
import type { ApprovalStepKind } from '@crewledger/contracts';
import type { Day } from '@crewledger/dates';
import type { ApprovalRequest, Db } from '@crewledger/db';
import { DirectoryService, type Colleague } from '../../platform/directory.service';
import { AppError } from '../../platform/problem';
import { isOwn, type Parties } from './own-request';
import { rulesFor } from './subjects';

type Request = Parties & Pick<ApprovalRequest, 'id' | 'companyId' | 'subjectType'>;

@Injectable()
export class AssigneeFinder {
  constructor(private readonly directory: DirectoryService) {}

  /**
   * Picks one person for a step. Nobody gets a request of their own, and nobody gets the same
   * request twice, because two steps are meant to be two people. When that leaves nobody of
   * the right kind, it goes to the nearest manager above, and then to a company admin.
   */
  async find(db: Db, request: Request, kind: ApprovalStepKind, today: Day): Promise<Colleague> {
    const { companyId } = request;
    const others = await exceptInvolved(db, request);

    const employeeId = await this.subjectOf(db, companyId, request);
    const line = employeeId
      ? others(await this.directory.lineAbove(db, companyId, employeeId, today))
      : [];

    if (kind === 'line_manager' || kind === 'managers_manager') {
      const lowest = kind === 'line_manager' ? 1 : 2;
      const manager = line.find(({ level }) => level >= lowest);
      if (manager) return manager;
    } else {
      const holders = others(await this.holders(db, companyId, employeeId, kind, today));
      if (holders.length > 0) return leastBusy(db, companyId, holders);
      const { required } = rulesFor(request.subjectType);
      if (required?.kind === kind) throw AppError.conflict('no_approver', required.message);
      if (line[0]) return line[0];
    }

    const admins = others(await this.directory.holdersOf(db, companyId, 'company_admin', today));
    if (admins.length > 0) return leastBusy(db, companyId, admins);
    throw AppError.conflict(
      'no_approver',
      'There is nobody left who may approve this. The company needs another company admin',
    );
  }

  /**
   * Finds someone for a step that `from` left undecided: the nearest manager above them, or
   * else a company admin. A role that the subject insists on stays with people who have it.
   * Null when there is nobody.
   */
  async above(
    db: Db,
    request: Request,
    kind: ApprovalStepKind,
    from: Colleague,
    today: Day,
  ): Promise<Colleague | null> {
    const { companyId } = request;
    const involved = await exceptInvolved(db, request);
    const others = <T extends Colleague>(people: T[]) =>
      involved(people).filter((person) => person.userId !== from.userId);

    const { required } = rulesFor(request.subjectType);
    const insists = required?.kind === kind;
    if (!insists && from.employeeId) {
      const line = await this.directory.lineAbove(db, companyId, from.employeeId, today);
      const [manager] = others(line);
      if (manager) return manager;
    }
    const role = insists ? required.kind : 'company_admin';
    const holders = others(await this.directory.holdersOf(db, companyId, role, today));
    return holders.length > 0 ? leastBusy(db, companyId, holders) : null;
  }

  /** Whose manager and department count: the person it is about, or else who asks. */
  private async subjectOf(db: Db, companyId: string, request: Parties): Promise<string | null> {
    if (request.aboutEmployeeId) return request.aboutEmployeeId;
    const accounts = await this.directory.accounts(db, companyId, [request.requestedBy]);
    return accounts.get(request.requestedBy)?.employeeId ?? null;
  }

  private async holders(
    db: Db,
    companyId: string,
    employeeId: string | null,
    kind: 'hr_partner' | 'payroll_admin' | 'company_admin',
    today: Day,
  ): Promise<Colleague[]> {
    if (kind !== 'hr_partner') return this.directory.holdersOf(db, companyId, kind, today);
    return employeeId ? this.directory.hrPartnersOf(db, companyId, employeeId, today) : [];
  }
}

/** Everyone who approved a step of a request, and everyone in whose place somebody did. */
export async function approversOf(
  db: Db,
  { id, companyId }: Pick<ApprovalRequest, 'id' | 'companyId'>,
): Promise<Set<string | null>> {
  const steps = await db.approvalStep.findMany({
    where: { companyId, requestId: id, status: 'approved' },
    select: { assigneeId: true, decidedBy: true },
  });
  return new Set(steps.flatMap((step) => [step.assigneeId, step.decidedBy]));
}

/** Leaves out the people a request belongs to and those who approved it already. */
async function exceptInvolved(db: Db, request: Request) {
  const approvers = await approversOf(db, request);
  return <T extends Colleague>(people: T[]) =>
    people.filter((person) => !isOwn(request, person) && !approvers.has(person.userId));
}

/** The one with the fewest steps waiting. Between equals, the first in the list. */
async function leastBusy(db: Db, companyId: string, people: Colleague[]): Promise<Colleague> {
  const waiting = await db.approvalStep.groupBy({
    by: ['assigneeId'],
    where: { companyId, status: 'waiting', assigneeId: { in: people.map((p) => p.userId) } },
    _count: { _all: true },
  });
  const load = new Map(waiting.map((row) => [row.assigneeId, row._count._all]));
  return people.reduce((best, person) =>
    (load.get(person.userId) ?? 0) < (load.get(best.userId) ?? 0) ? person : best,
  );
}
