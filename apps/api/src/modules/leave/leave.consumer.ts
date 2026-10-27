import { addStandardLeaveTypes } from '@crewledger/db';
import { EventConsumer, OnEvent, type DomainEvent } from '../../platform/events';
import { PrismaService } from '../../platform/prisma.service';

@EventConsumer('leave')
export class LeaveConsumer {
  constructor(private readonly prisma: PrismaService) {}

  @OnEvent('company.created')
  async companyCreated({ payload }: DomainEvent<'company.created'>): Promise<void> {
    await this.prisma.transaction((tx) => addStandardLeaveTypes(tx, payload.companyId));
  }
}
