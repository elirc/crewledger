import { Injectable } from '@nestjs/common';
import type { ApprovalStepKind } from '@crewledger/contracts';
import type { Day } from '@crewledger/dates';
import type { Db } from '@crewledger/db';
import { DirectoryService, type Colleague } from '../../platform/directory.service';
import { AppError } from '../../platform/problem';
import { isOwn, type Parties } from './own-request';

@Injectable()
export class AssigneeFinder {
  constructor(private readonly directory: DirectoryService) {}

  /**
   * Picks one person for a step. Nobody gets a request of their own. When that leaves nobody
   * of the right kind, it goes to the nearest manager above, and then to a company admin.
   */
  async find(
    db: Db,
    companyId: string,
    request: Parties,
    kind: ApprovalStepKind,
    today: Day,
  ): Promise<Colleague> {
    const others = <T extends Colleague>(people: T[]) =>
      people.filter((person) => !isOwn(request, person));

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
      if (line[0]) return line[0];
    }

    const admins = others(await this.directory.holdersOf(db, companyId, 'company_admin', today));
    if (admins.length > 0) return leastBusy(db, companyId, admins);
    throw AppError.conflict(
      'no_approver',
      'There is nobody left who may approve this. The company needs another company admin',
    );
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
