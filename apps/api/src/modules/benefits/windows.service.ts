import { Injectable } from '@nestjs/common';
import type { EnrolmentWindowDetails, SaveEnrolmentWindow } from '@crewledger/contracts';
import { toDate, toDay, type Day } from '@crewledger/dates';
import type { Db, EnrolmentWindow } from '@crewledger/db';
import { AccessService } from '../../platform/access.service';
import type { UserActor } from '../../platform/actor';
import { PrismaService } from '../../platform/prisma.service';
import { AppError } from '../../platform/problem';
import { AuditService } from '../audit';
import { CompaniesService } from '../companies';

/** When people can choose. The same for everyone in the company. */
@Injectable()
export class WindowsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly companies: CompaniesService,
  ) {}

  /** Newest first. */
  async list(actor: UserActor): Promise<EnrolmentWindowDetails[]> {
    this.access.assertCompany(actor, 'benefit_plan.read');
    const rows = await this.prisma.client.enrolmentWindow.findMany({
      where: { companyId: actor.companyId },
      orderBy: { opensOn: 'desc' },
    });
    return rows.map(describeWindow);
  }

  async create(actor: UserActor, input: SaveEnrolmentWindow): Promise<EnrolmentWindowDetails> {
    this.access.assertCompany(actor, 'benefit_plan.update');
    const { companyId, today } = actor;
    assertNotOver(input, today);
    return this.prisma.transaction(async (tx) => {
      await this.companies.lock(tx, companyId);
      await assertNoOther(tx, companyId, input);
      const row = await tx.enrolmentWindow.create({ data: { companyId, ...columns(input) } });
      await this.audit.record(tx, actor, 'enrolment_window.created', target(row), input);
      return describeWindow(row);
    });
  }

  /**
   * After it has opened, people have chosen for the day on which their choices start. The closing
   * day can still move, also when it has passed, for those who were too late.
   */
  async update(
    actor: UserActor,
    id: string,
    input: SaveEnrolmentWindow,
  ): Promise<EnrolmentWindowDetails> {
    this.access.assertCompany(actor, 'benefit_plan.update');
    const { companyId, today } = actor;
    return this.prisma.transaction(async (tx) => {
      const before = await this.lock(tx, companyId, id);
      const fields = (['opensOn', 'closesOn', 'startsOn'] as const).filter(
        (field) => before[field] !== input[field],
      );
      if (fields.length === 0) return before;
      if (before.opensOn <= today) {
        const refused = fields.filter((field) => field !== 'closesOn');
        if (refused.length > 0) throw hasOpened('only its closing day can change', refused);
      }
      assertNotOver(input, today);
      await assertNoOther(tx, companyId, input, id);
      const row = await tx.enrolmentWindow.update({
        where: { companyId, id },
        data: columns(input),
      });
      const { id: _id, ...from } = before;
      await this.audit.record(tx, actor, 'enrolment_window.updated', target(row), {
        from,
        to: input,
      });
      return describeWindow(row);
    });
  }

  async remove(actor: UserActor, id: string): Promise<void> {
    this.access.assertCompany(actor, 'benefit_plan.update');
    const { companyId, today } = actor;
    await this.prisma.transaction(async (tx) => {
      const { id: _id, ...days } = await this.lock(tx, companyId, id);
      if (days.opensOn <= today) throw hasOpened('it cannot be removed. Close it instead');
      const row = await tx.enrolmentWindow.delete({ where: { companyId, id } });
      await this.audit.record(tx, actor, 'enrolment_window.removed', target(row), days);
    });
  }

  /** One change of the company's windows at a time, because each is compared with the others. */
  private async lock(tx: Db, companyId: string, id: string): Promise<EnrolmentWindowDetails> {
    await this.companies.lock(tx, companyId);
    const row = await tx.enrolmentWindow.findUnique({ where: { companyId, id } });
    if (!row) throw AppError.notFound('The enrolment window');
    return describeWindow(row);
  }
}

function assertNotOver({ closesOn }: SaveEnrolmentWindow, today: Day): void {
  if (closesOn >= today) return;
  const message = 'Choose today or a later day';
  throw AppError.invalid('window_in_the_past', 'This window would have closed already', [
    { path: 'closesOn', message },
  ]);
}

/** With two open windows, nobody could say from which day on a choice counts. */
async function assertNoOther(
  tx: Db,
  companyId: string,
  { opensOn, closesOn }: SaveEnrolmentWindow,
  id?: string,
): Promise<void> {
  const others = await tx.enrolmentWindow.count({
    where: {
      companyId,
      id: { not: id },
      opensOn: { lt: toDate(closesOn) },
      closesOn: { gt: toDate(opensOn) },
    },
  });
  if (others === 0) return;
  throw AppError.conflict('window_overlaps', 'Another window is open on some of these days', [
    { path: 'opensOn', message: 'Choose days on which no other window is open' },
  ]);
}

const hasOpened = (consequence: string, fields: string[] = []) =>
  AppError.conflict(
    'window_has_opened',
    `This window has opened, so ${consequence}`,
    fields.map((path) => ({ path, message: 'This cannot change after the window has opened' })),
  );

const columns = ({ opensOn, closesOn, startsOn }: SaveEnrolmentWindow) => ({
  opensOn: toDate(opensOn),
  closesOn: toDate(closesOn),
  startsOn: toDate(startsOn),
});

export const describeWindow = (row: EnrolmentWindow): EnrolmentWindowDetails => ({
  id: row.id,
  opensOn: toDay(row.opensOn),
  closesOn: toDay(row.closesOn),
  startsOn: toDay(row.startsOn),
});

const target = ({ id, companyId }: EnrolmentWindow) => ({
  type: 'enrolment_window',
  id,
  companyId,
});
