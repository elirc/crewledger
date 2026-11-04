import { addStandardLeaveTypes } from '@crewledger/db';
import { EventConsumer, OnEvent, type DomainEvent } from '../../platform/events';
import { PrismaService } from '../../platform/prisma.service';
import { RequestsService } from './requests.service';

@EventConsumer('leave')
export class LeaveConsumer {
  constructor(
    private readonly prisma: PrismaService,
    private readonly requests: RequestsService,
  ) {}

  @OnEvent('company.created')
  async companyCreated({ payload }: DomainEvent<'company.created'>): Promise<void> {
    await this.prisma.transaction((tx) => addStandardLeaveTypes(tx, payload.companyId));
  }

  @OnEvent('approval.completed')
  async approvalCompleted({
    companyId,
    payload,
  }: DomainEvent<'approval.completed'>): Promise<void> {
    if (payload.subjectType !== 'leave_request') return;
    await this.requests.complete(companyId!, payload.subjectId, payload.outcome);
  }

  @OnEvent('holidays.changed')
  async holidaysChanged({ companyId, payload }: DomainEvent<'holidays.changed'>): Promise<void> {
    await this.requests.recount(companyId!, payload);
  }

  @OnEvent('job.changed')
  async jobChanged({ companyId, payload }: DomainEvent<'job.changed'>): Promise<void> {
    const { employeeId, effectiveFrom, effectiveTo } = payload;
    await this.requests.recount(companyId!, { from: effectiveFrom, to: effectiveTo }, employeeId);
  }
}
