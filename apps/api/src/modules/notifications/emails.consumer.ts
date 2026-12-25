import { Inject } from '@nestjs/common';
import { todayIn } from '@crewledger/dates';
import { Clock } from '../../platform/clock';
import { DirectoryService } from '../../platform/directory.service';
import { ENV, type Env } from '../../platform/env';
import { EventConsumer, OnEvent, type DomainEvent } from '../../platform/events';
import { Mailer } from '../../platform/mailer';
import { PrismaService } from '../../platform/prisma.service';
import { CompaniesService } from '../companies';

/** Sends the emails, one at a time and apart from everything else. */
@EventConsumer('emails')
export class EmailsConsumer {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly directory: DirectoryService,
    private readonly companies: CompaniesService,
    private readonly mailer: Mailer,
  ) {}

  /**
   * When we stop after sending and before writing that down, the person gets the same email twice.
   * The other way round they would get none, and nobody would know.
   */
  @OnEvent('notification.created')
  async created({ companyId, payload }: DomainEvent<'notification.created'>): Promise<void> {
    const db = this.prisma.client;
    const row = await db.notification.findFirst({
      where: { companyId: companyId!, id: payload.notificationId, emailedAt: null },
    });
    if (!row) return;
    const { id, userId, title } = row;

    // Asked again here, because a retry can be late and someone may have left since.
    const { name, timeZone } = await this.companies.details(row.companyId);
    const today = todayIn(timeZone, this.clock.now());
    const addresses = await this.directory.addressesOf(db, row.companyId, [userId], today);
    const to = addresses.get(userId);
    if (to === undefined) return;

    await this.mailer.send({ id, to, subject: title, text: this.text(title, row.link, name) });
    await db.notification.update({ where: { id }, data: { emailedAt: this.clock.now() } });
  }

  private text(title: string, link: string | null, company: string): string {
    const lines = [title];
    if (link !== null) lines.push(`${this.env.WEB_ORIGIN}${link}`);
    lines.push(`You get this because you have an account at ${company} on Crewledger.`);
    return `${lines.join('\n\n')}\n`;
  }
}
