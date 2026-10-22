import { Logger } from '@nestjs/common';
import { Clock } from '../../platform/clock';
import { DirectoryService } from '../../platform/directory.service';
import { EventConsumer, OnEvent, Scheduled } from '../../platform/events';
import { PrismaService } from '../../platform/prisma.service';
import { IdentityService } from './identity.service';

const EVERY = 10 * 60 * 1000;

/** Closes the accounts of people who have left. */
@EventConsumer('identity')
export class LeaversService {
  private readonly logger = new Logger(LeaversService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly directory: DirectoryService,
    private readonly identity: IdentityService,
  ) {}

  /**
   * Looks for everyone whose end date has come, also those of an earlier run that failed. The
   * event is for someone whose last day was recorded too late. For everybody else it comes
   * before the end date, and there is nothing to close yet.
   */
  @OnEvent('employee.terminated')
  @Scheduled('identity.close-accounts-of-leavers', EVERY)
  async closeAccounts(): Promise<void> {
    const now = this.clock.now();
    const leavers = await this.directory.openAccountsOfLeavers(this.prisma.client, now);
    for (const { companyId, employeeId } of leavers) {
      // One that fails must not hold up the rest. It is still open, so the next run tries again.
      await this.close(companyId, employeeId, now).catch((error: unknown) =>
        this.logger.error({ companyId, employeeId, err: error }, 'could not close an account'),
      );
    }
  }

  private close(companyId: string, employeeId: string, now: Date): Promise<void> {
    return this.prisma.transaction(async (tx) => {
      // HR may have taken the last day back since we looked.
      if (!(await this.directory.hasLeft(tx, companyId, employeeId, now))) return;
      await this.identity.disableAccount(tx, companyId, employeeId);
    });
  }
}
