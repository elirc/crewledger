import { Injectable } from '@nestjs/common';
import type {
  Approval,
  ApprovalFacts,
  ApprovalPage,
  ApprovalQuery,
  ApprovalStepKind,
  ApprovalSubjectType,
  DecideApproval,
} from '@crewledger/contracts';
import type { Day } from '@crewledger/dates';
import type { ApprovalRequest, Db, Prisma } from '@crewledger/db';
import type { UserActor } from '../../platform/actor';
import { Clock } from '../../platform/clock';
import { DirectoryService } from '../../platform/directory.service';
import { Outbox } from '../../platform/events';
import { PrismaService } from '../../platform/prisma.service';
import { AppError } from '../../platform/problem';
import { ApprovalPoliciesService } from './approval-policies.service';
import { AssigneeFinder } from './assignee-finder';
import { isOwn } from './own-request';
import { rulesFor } from './subjects';

export interface NewApproval {
  subjectType: ApprovalSubjectType;
  subjectId: string;
  /** The employee it is about, if it is about one. They may not decide on it either. */
  aboutEmployeeId?: string;
  /**
   * One line that says what this is, such as "Pay change for Petra Vance". Never put an
   * amount or a reason for leave in it. It is shown in lists, without asking you first.
   */
  summary: string;
  /** The page with the details, as a path in the web app. You decide there who sees what. */
  link: string;
  /** For the conditions in a policy. They are looked at once and not stored. */
  facts?: ApprovalFacts;
}

const withSteps = {
  steps: { orderBy: { position: 'asc' } },
} satisfies Prisma.ApprovalRequestInclude;
type RequestWithSteps = Prisma.ApprovalRequestGetPayload<{ include: typeof withSteps }>;

/**
 * Takes a request past the people who have to agree. It does not know what it is about. The
 * module that started it hears the outcome as `approval.completed`.
 */
@Injectable()
export class ApprovalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly directory: DirectoryService,
    private readonly outbox: Outbox,
    private readonly policies: ApprovalPoliciesService,
    private readonly assignees: AssigneeFinder,
  ) {}

  /** Returns the ID of the request. A subject has one waiting request at a time. */
  async start(tx: Db, actor: UserActor, input: NewApproval): Promise<string> {
    const { companyId, userId, today } = actor;
    const { subjectType, subjectId, aboutEmployeeId, summary, link, facts = {} } = input;
    const chain = await this.policies.chainFor(tx, companyId, subjectType, facts);

    const [request] = await tx.approvalRequest.createManyAndReturn({
      data: [
        { companyId, subjectType, subjectId, aboutEmployeeId, requestedBy: userId, summary, link },
      ],
      skipDuplicates: true,
    });
    if (!request)
      throw AppError.conflict('approval_waiting', 'This is waiting for approval already');
    await tx.approvalStep.createMany({
      data: chain.map(({ kind }, index) => ({
        companyId,
        requestId: request.id,
        position: index + 1,
        kind,
      })),
    });
    await this.advance(tx, request, today);
    return request.id;
  }

  /**
   * Withdraws a request that is still waiting. Safe to repeat. If someone decided it in the
   * meantime it answers `approval_completed`, and the outcome is on its way to you.
   */
  async cancel(
    tx: Db,
    companyId: string,
    subjectType: ApprovalSubjectType,
    subjectId: string,
  ): Promise<void> {
    // The lock makes us wait for a decision that is under way, and then see it.
    const [latest] = await tx.$queryRaw<Pick<ApprovalRequest, 'id' | 'status'>[]>`
      SELECT id, status::text FROM approval_requests
      WHERE company_id = ${companyId}::uuid AND subject_type = ${subjectType}
        AND subject_id = ${subjectId}::uuid
      ORDER BY id DESC LIMIT 1 FOR UPDATE`;
    if (!latest || latest.status === 'cancelled') return;
    if (latest.status !== 'waiting') {
      throw AppError.conflict('approval_completed', 'Someone has just decided on this');
    }
    await this.close(tx, latest.id, 'cancelled');
  }

  async decide(actor: UserActor, stepId: string, input: DecideApproval): Promise<void> {
    const { companyId, userId, today } = actor;
    await this.prisma.transaction(async (tx) => {
      const step = await lockStep(tx, companyId, stepId);
      if (!step) throw AppError.notFound('The approval step');
      if (step.assigneeId !== userId || !(await this.mayDecide(tx, actor, step))) {
        throw AppError.forbidden();
      }
      if (isOwn(step.request, { userId, employeeId: actor.employeeId ?? null })) {
        throw new AppError(403, 'own_request', 'Someone else has to decide on your own request');
      }
      if (step.status !== 'waiting') {
        throw AppError.conflict('step_not_waiting', 'This has been decided or withdrawn already');
      }

      const approved = input.decision === 'approve';
      await tx.approvalStep.update({
        where: { id: step.id },
        data: {
          status: approved ? 'approved' : 'rejected',
          decidedAt: this.clock.now(),
          comment: input.comment || null,
        },
      });
      if (approved && (await this.advance(tx, step.request, today))) return;

      const outcome = approved ? 'approved' : 'rejected';
      const { id: requestId, subjectType, subjectId, requestedBy } = step.request;
      await this.close(tx, requestId, outcome);
      await this.outbox.publish(tx, companyId, 'approval.completed', {
        requestId,
        subjectType: subjectType as ApprovalSubjectType,
        subjectId,
        requestedBy,
        outcome,
      });
    });
  }

  /**
   * Whether the subject waits for this person's decision. For the module that owns it: an
   * approver of a pay change sees the amounts in it, but only for as long as this is true.
   */
  async isWaitingFor(
    actor: UserActor,
    subjectType: ApprovalSubjectType,
    subjectId: string,
  ): Promise<boolean> {
    const { companyId, userId } = actor;
    const db = this.prisma.client;
    const step = await db.approvalStep.findFirst({
      where: {
        companyId,
        assigneeId: userId,
        status: 'waiting',
        request: { subjectType, subjectId },
      },
      include: { request: true },
    });
    return step !== null && this.mayDecide(db, actor, step);
  }

  /** What waits comes in the order it was sent, and everything else with the newest first. */
  async list(actor: UserActor, { box, cursor, limit }: ApprovalQuery): Promise<ApprovalPage> {
    const rows =
      box === 'sent'
        ? await this.sent(actor, cursor, limit + 1)
        : await this.assigned(actor, box, cursor, limit + 1);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      items: await this.describe(actor, page, box === 'done'),
      nextCursor: rows.length > limit && last ? (last.stepId ?? last.request.id) : null,
    };
  }

  private async sent({ companyId, userId }: UserActor, cursor: string | undefined, take: number) {
    const requests = await this.prisma.client.approvalRequest.findMany({
      where: { companyId, requestedBy: userId, id: { lt: cursor } },
      orderBy: { id: 'desc' },
      take,
      include: withSteps,
    });
    return requests.map((request) => ({ request, stepId: null }));
  }

  private async assigned(
    actor: UserActor,
    box: 'waiting' | 'done',
    cursor: string | undefined,
    take: number,
  ) {
    // These are about other people, and someone who has left has no business with them.
    if (!(await this.isUsable(this.prisma.client, actor))) return [];
    const waiting = box === 'waiting';
    const steps = await this.prisma.client.approvalStep.findMany({
      where: {
        companyId: actor.companyId,
        assigneeId: actor.userId,
        status: waiting ? 'waiting' : { in: ['approved', 'rejected'] },
        id: waiting ? { gt: cursor } : { lt: cursor },
      },
      orderBy: { id: waiting ? 'asc' : 'desc' },
      take,
      include: { request: { include: withSteps } },
    });
    return steps.map((step) => ({ request: step.request, stepId: step.id }));
  }

  /**
   * A comment can say something about pay, and an approver sees pay only while a request waits
   * for them. So with `isOver` they get no comments but their own.
   */
  private async describe(
    { companyId, userId }: UserActor,
    rows: { request: RequestWithSteps; stepId: string | null }[],
    isOver: boolean,
  ): Promise<Approval[]> {
    const accounts = await this.directory.accounts(
      this.prisma.client,
      companyId,
      rows.flatMap(({ request }) => [
        request.requestedBy,
        ...request.steps.flatMap((step) => step.assigneeId ?? []),
      ]),
    );
    const person = (id: string) => ({ id, name: accounts.get(id)!.name });
    return rows.map(({ request, stepId }) => ({
      id: request.id,
      subjectType: request.subjectType as ApprovalSubjectType,
      subjectId: request.subjectId,
      summary: request.summary,
      link: request.link,
      status: request.status,
      requestedBy: person(request.requestedBy),
      requestedAt: request.createdAt.toISOString(),
      steps: request.steps.map((step) => ({
        id: step.id,
        kind: step.kind,
        status: step.status,
        assignee: step.assigneeId ? person(step.assigneeId) : null,
        decidedAt: step.decidedAt?.toISOString() ?? null,
        ...(!isOver || step.assigneeId === userId ? { comment: step.comment } : {}),
      })),
      stepId,
    }));
  }

  /** Hands the request to the next approver. False when every step has been decided. */
  private async advance(tx: Db, request: ApprovalRequest, today: Day): Promise<boolean> {
    const { id: requestId, companyId, subjectId } = request;
    const next = await tx.approvalStep.findFirst({
      where: { companyId, requestId, status: 'upcoming' },
      orderBy: { position: 'asc' },
    });
    if (!next) return false;
    const { userId } = await this.assignees.find(tx, request, next.kind, today);
    await tx.approvalStep.update({
      where: { id: next.id },
      data: { status: 'waiting', assigneeId: userId, activatedAt: this.clock.now() },
    });
    await this.outbox.publish(tx, companyId, 'approval.requested', {
      requestId,
      stepId: next.id,
      assigneeId: userId,
      subjectType: request.subjectType as ApprovalSubjectType,
      subjectId,
    });
    return true;
  }

  private async close(tx: Db, requestId: string, status: 'approved' | 'rejected' | 'cancelled') {
    await tx.approvalRequest.update({
      where: { id: requestId },
      data: { status, completedAt: this.clock.now() },
    });
    await tx.approvalStep.updateMany({
      where: { requestId, status: { in: ['upcoming', 'waiting'] } },
      data: { status: 'skipped' },
    });
  }

  /**
   * Having been asked is enough, even when someone has a different job by now. Only a role that
   * the subject insists on has to be there on the day of the decision too.
   */
  private async mayDecide(
    db: Db,
    actor: UserActor,
    step: { kind: ApprovalStepKind; request: ApprovalRequest },
  ): Promise<boolean> {
    const { required } = rulesFor(step.request.subjectType);
    if (required?.kind === step.kind && !actor.roles.includes(required.kind)) return false;
    return this.isUsable(db, actor);
  }

  private isUsable(db: Db, { companyId, userId, today }: UserActor): Promise<boolean> {
    return this.directory.isUsable(db, companyId, userId, today);
  }
}

/**
 * Locks the request and then reads the step, so that two decisions, or a decision and a
 * cancellation, happen one after the other and the second one sees the first.
 */
async function lockStep(tx: Db, companyId: string, stepId: string) {
  await tx.$queryRaw`
    SELECT 1 FROM approval_requests
    WHERE company_id = ${companyId}::uuid
      AND id = (SELECT request_id FROM approval_steps WHERE id = ${stepId}::uuid)
    FOR UPDATE`;
  return tx.approvalStep.findFirst({
    where: { companyId, id: stepId },
    include: { request: true },
  });
}
