import { Injectable, Logger } from '@nestjs/common';
import { todayIn } from '@crewledger/dates';
import { Clock } from '../../platform/clock';
import { Scheduled } from '../../platform/events';
import { PrismaService } from '../../platform/prisma.service';
import { CompaniesService } from '../companies';
import { PaySchedulesService } from './pay-schedules.service';

const EVERY_MS = 60 * 60_000;

/** Keeps the periods of every schedule a year ahead. */
@Injectable()
export class PeriodsJob {
  private readonly logger = new Logger(PeriodsJob.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly companies: CompaniesService,
    private readonly schedules: PaySchedulesService,
  ) {}

  /** Also for suspended companies, because the people there still work. */
  @Scheduled('payroll.add-periods', EVERY_MS)
  async run(): Promise<void> {
    const now = this.clock.now();
    const schedules = await this.prisma.client.paySchedule.findMany({
      select: { id: true, companyId: true },
    });
    for (const { id, companyId } of schedules) {
      // One that fails must not hold up the rest. The next run tries it again.
      await this.extend(companyId, id, now).catch((error: unknown) =>
        this.logger.error({ companyId, scheduleId: id, err: error }, 'could not add periods'),
      );
    }
  }

  private async extend(companyId: string, scheduleId: string, now: Date): Promise<void> {
    const { timeZone } = await this.companies.details(companyId);
    await this.schedules.extend(companyId, scheduleId, todayIn(timeZone, now));
  }
}
