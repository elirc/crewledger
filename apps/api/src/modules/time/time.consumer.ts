import { EventConsumer, OnEvent, type DomainEvent } from '../../platform/events';
import { TimesheetsService } from './timesheets.service';

@EventConsumer('time')
export class TimeConsumer {
  constructor(private readonly timesheets: TimesheetsService) {}

  @OnEvent('approval.completed')
  async approvalCompleted({
    companyId,
    payload,
  }: DomainEvent<'approval.completed'>): Promise<void> {
    if (payload.subjectType !== 'timesheet') return;
    const { requestId, subjectId, outcome } = payload;
    await this.timesheets.complete(companyId!, subjectId, requestId, outcome);
  }
}
