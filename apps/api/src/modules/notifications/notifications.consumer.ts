import type { ApprovalSubjectType, NotificationKind } from '@crewledger/contracts';
import { todayIn } from '@crewledger/dates';
import { Clock } from '../../platform/clock';
import { DirectoryService } from '../../platform/directory.service';
import { EventConsumer, OnEvent, type DomainEvent } from '../../platform/events';
import { PrismaService } from '../../platform/prisma.service';
import { ApprovalsService } from '../approvals';
import { CompaniesService } from '../companies';
import { PeopleService } from '../people';
import { NotificationsService, type Occasion } from './notifications.service';

/**
 * Decides who hears about what. The table in docs/permissions.md has the same rules in words, and
 * the reasons. Before you add an event here, check who may know that it happened at all. Nobody is
 * told that someone is going to leave, for example.
 */
@EventConsumer('notifications')
export class NotificationsConsumer {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly directory: DirectoryService,
    private readonly approvals: ApprovalsService,
    private readonly companies: CompaniesService,
    private readonly people: PeopleService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Tells whoever can decide right now: the person who was asked, and who stands in for them. */
  @OnEvent('approval.requested')
  async approvalRequested(event: DomainEvent<'approval.requested'>): Promise<void> {
    const { stepId, assigneeId } = event.payload;
    const occasion = await this.occasion(event, 'approval_requested');
    const { companyId, today } = occasion;
    const step = await this.approvals.whoDecides(companyId, stepId, today);
    // It was decided or withdrawn before we got here, or it went to someone else. They have an
    // event of their own.
    if (step?.assigneeId !== assigneeId) return;

    const what = subject(step.subjectType, step.summary);
    const messages = step.deciders.map(({ userId, inPlaceOf }) => ({
      userId,
      title: inPlaceOf ? `To decide for ${inPlaceOf}: ${what}` : `To decide: ${what}`,
      link: '/approvals',
    }));
    await this.notifications.tell(occasion, messages);
  }

  /** Without the comment. It can say something about pay, and the page shows it anyway. */
  @OnEvent('approval.completed')
  async approvalCompleted(event: DomainEvent<'approval.completed'>): Promise<void> {
    const { requestId, subjectType, requestedBy, outcome } = event.payload;
    const occasion = await this.occasion(event, 'approval_completed');
    const summary = await this.approvals.summaryOf(occasion.companyId, requestId);
    const what = subject(subjectType, summary);
    const title = outcome === 'approved' ? `Approved: ${what}` : `Rejected: ${what}`;
    await this.notifications.tell(occasion, [
      { userId: requestedBy, title, link: '/approvals/sent' },
    ]);
  }

  /**
   * The manager they are going to have, and the HR partners who look after them. Until the first
   * day, nobody else may know, apart from people who can look it up.
   */
  @OnEvent('employee.hired')
  async employeeHired(event: DomainEvent<'employee.hired'>): Promise<void> {
    const { employeeId } = event.payload;
    const occasion = await this.occasion(event, 'employee_hired');
    const { companyId, today } = occasion;
    const db = this.prisma.client;
    const above = await this.directory.lineAbove(db, companyId, employeeId, today);
    const partners = await this.directory.hrPartnersOf(db, companyId, employeeId, today);
    // Someone can be both.
    const userIds = new Set(
      [...above.filter(({ level }) => level === 1), ...partners].map(({ userId }) => userId),
    );

    const names = await this.people.names(companyId, [employeeId]);
    const { from: firstDay } = await this.prisma.transaction((tx) =>
      this.people.lockEmployment(tx, companyId, employeeId),
    );
    const title = `New colleague: ${names.get(employeeId)}, first day ${firstDay}`;
    const link = `/people/${employeeId}`;
    await this.notifications.tell(
      occasion,
      [...userIds].map((userId) => ({ userId, title, link })),
    );
  }

  /** For the people who run payroll. Employees hear about it once there are payslips to look at. */
  @OnEvent('payroll.run_finalised')
  async payrollRunFinalised(event: DomainEvent<'payroll.run_finalised'>): Promise<void> {
    const occasion = await this.occasion(event, 'payroll_run_finalised');
    await this.tellPayrollAdmins(occasion, 'A payroll run is finalised', null);
  }

  /**
   * Both roles let someone see the pay of others, so the payroll admins have to hear of it. Also
   * when the role is gone again by now, because in between it was there.
   */
  @OnEvent('user.role_granted')
  async roleGranted(event: DomainEvent<'user.role_granted'>): Promise<void> {
    const { userId, role, grantedBy } = event.payload;
    if (role === 'company_admin') return;
    const occasion = await this.occasion(event, 'role_granted');
    const { companyId } = occasion;
    const db = this.prisma.client;
    const accounts = await this.directory.accounts(db, companyId, [userId, grantedBy]);
    const person = accounts.get(userId)!;
    const admin = accounts.get(grantedBy)!;
    // An HR partner who gets another department is the same event as someone who becomes one.
    const what =
      role === 'payroll_admin'
        ? `${admin.name} made ${person.name} a payroll admin`
        : `${admin.name} let ${person.name} look after more people as an HR partner`;
    const link = person.employeeId && `/people/${person.employeeId}`;
    await this.tellPayrollAdmins(occasion, what, link);
  }

  /**
   * The person themself, whoever changed it, because that is how they notice a theft. When it was
   * them, they get it too: it may have been someone else in their session. There is no link, so
   * that nobody learns to follow one from an email about their bank account.
   */
  @OnEvent('bank_account.changed')
  async bankAccountChanged(event: DomainEvent<'bank_account.changed'>): Promise<void> {
    const occasion = await this.occasion(event, 'bank_account_changed');
    const { companyId } = occasion;
    const db = this.prisma.client;
    const userId = await this.directory.ownAccountOf(db, companyId, event.payload.employeeId);
    if (userId === null) return;

    // The time of this change. The row in use can be from a later one by now.
    const { createdAt } = await db.outboxEvent.findUniqueOrThrow({
      where: { id: event.id },
      select: { createdAt: true },
    });
    const { timeZone } = await this.companies.details(companyId);
    const when = `${todayIn(timeZone, createdAt)} at ${timeIn(timeZone, createdAt)}`;
    const title =
      `The bank account for your pay was changed on ${when}. ` +
      'If that was not you, tell payroll and HR at once';
    await this.notifications.tell(occasion, [{ userId, title, link: null }]);
  }

  private async tellPayrollAdmins(
    occasion: Occasion,
    title: string,
    link: string | null,
  ): Promise<void> {
    const { companyId, today } = occasion;
    const db = this.prisma.client;
    const admins = await this.directory.holdersOf(db, companyId, 'payroll_admin', today);
    await this.notifications.tell(
      occasion,
      admins.map(({ userId }) => ({ userId, title, link })),
    );
  }

  private async occasion(
    { id: eventId, companyId }: DomainEvent,
    kind: NotificationKind,
  ): Promise<Occasion> {
    if (companyId === null) throw new Error(`event ${eventId} has no company`);
    const { timeZone } = await this.companies.details(companyId);
    return { eventId, companyId, kind, today: todayIn(timeZone, this.clock.now()) };
  }
}

/** Hours and minutes, such as `14:05`. */
const timeIn = (timeZone: string, moment: Date) =>
  new Intl.DateTimeFormat('en-GB', { timeZone, timeStyle: 'short' }).format(moment);

/**
 * An approver may see whose pay is about to change, but only for as long as the request waits for
 * them. A notification stays, and an email is out of our hands. So for pay, neither has a name.
 */
const subject = (subjectType: ApprovalSubjectType, summary: string) =>
  subjectType === 'compensation_change' ? 'a pay change' : summary;
