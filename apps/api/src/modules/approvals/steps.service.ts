import { Injectable } from '@nestjs/common';
import type { ApprovalSubjectType } from '@crewledger/contracts';
import { addDays, todayIn, type Day } from '@crewledger/dates';
import type { ApprovalRequest, ApprovalStep, Db } from '@crewledger/db';
import { Clock } from '../../platform/clock';
import { DirectoryService, type Colleague } from '../../platform/directory.service';
import { Outbox } from '../../platform/events';
import { CalendarService, CompaniesService } from '../companies';
import { AssigneeFinder } from './assignee-finder';
import { afterWorkingHours } from './working-hours';

export interface LockedStep extends ApprovalStep {
  request: ApprovalRequest;
  /** Null until it is the step's turn. */
  assignee: Colleague | null;
}

/** Gives steps to people. */
@Injectable()
export class StepsService {
  constructor(
    private readonly clock: Clock,
    private readonly directory: DirectoryService,
    private readonly outbox: Outbox,
    private readonly assignees: AssigneeFinder,
    private readonly companies: CompaniesService,
    private readonly calendar: CalendarService,
  ) {}

  /**
   * Locks the request and then reads the step, so that two decisions, or a decision and a
   * cancellation, happen one after the other and the second one sees the first.
   */
  async lock(tx: Db, companyId: string, stepId: string): Promise<LockedStep | null> {
    await tx.$queryRaw`
      SELECT 1 FROM approval_requests
      WHERE company_id = ${companyId}::uuid
        AND id = (SELECT request_id FROM approval_steps WHERE id = ${stepId}::uuid)
      FOR UPDATE`;
    const step = await tx.approvalStep.findFirst({
      where: { companyId, id: stepId },
      include: { request: true },
    });
    if (!step) return null;
    const { assigneeId } = step;
    const accounts = await this.directory.accounts(tx, companyId, assigneeId ? [assigneeId] : []);
    return { ...step, assignee: (assigneeId && accounts.get(assigneeId)) || null };
  }

  /** Hands the request to the next approver. False when every step has been decided. */
  async advance(tx: Db, request: ApprovalRequest, today: Day): Promise<boolean> {
    const { id: requestId, companyId } = request;
    const next = await tx.approvalStep.findFirst({
      where: { companyId, requestId, status: 'upcoming' },
      orderBy: { position: 'asc' },
    });
    if (!next) return false;
    const { userId } = await this.assignees.find(tx, request, next.kind, today);
    const activatedAt = this.clock.now();
    const { escalateAfterHours: hours } = next;
    const dueAt = hours === null ? null : await this.dueAt(tx, companyId, activatedAt, hours);
    await tx.approvalStep.update({
      where: { id: next.id },
      data: { status: 'waiting', assigneeId: userId, activatedAt, dueAt },
    });
    await this.announce(tx, request, next.id, userId);
    return true;
  }

  private async dueAt(tx: Db, companyId: string, start: Date, hours: number): Promise<Date> {
    const { timeZone } = await this.companies.details(companyId, tx);
    const from = todayIn(timeZone, start);
    // Far more days than it can take, also when the offices close for two weeks.
    const until = addDays(from, hours + 30);
    const holidays = await this.calendar.holidaysBetween(companyId, from, until, tx);
    return afterWorkingHours(start, hours, timeZone, new Set(holidays.map(({ day }) => day)));
  }

  private announce(tx: Db, request: ApprovalRequest, stepId: string, assigneeId: string) {
    const { id: requestId, companyId, subjectType, subjectId } = request;
    return this.outbox.publish(tx, companyId, 'approval.requested', {
      requestId,
      stepId,
      assigneeId,
      subjectType: subjectType as ApprovalSubjectType,
      subjectId,
    });
  }
}
