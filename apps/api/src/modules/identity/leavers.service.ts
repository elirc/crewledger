import { Clock } from '../../platform/clock';
import { DirectoryService } from '../../platform/directory.service';
import { EventConsumer, OnEvent, Scheduled } from '../../platform/events';
import { PrismaService } from '../../platform/prisma.service';
import { IdentityService } from './identity.service';

const EVERY = 10 * 60 * 1000;

/** Closes the accounts of people who have left. */
@EventConsumer('identity')
export class LeaversService {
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
    const { client } = this.prisma;
    const leavers = await this.directory.openAccountsOfLeavers(client, this.clock.now());
    for (const { companyId, employeeId } of leavers) {
      await this.prisma.transaction((tx) =>
        this.identity.disableAccount(tx, companyId, employeeId),
      );
    }
  }
}
