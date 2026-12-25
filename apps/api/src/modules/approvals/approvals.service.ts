import { Injectable } from '@nestjs/common';
import type {
  Approval,
  ApprovalFacts,
  ApprovalPage,
  ApprovalQuery,
  ApprovalSubjectType,
  DecideApproval,
} from '@crewledger/contracts';
import type { Day } from '@crewledger/dates';
import type { ApprovalRequest, Db, Prisma } from '@crewledger/db';
import type { UserActor } from '../../platform/actor';
import { Clock } from '../../platform/clock';
import { DirectoryService, type Colleague } from '../../platform/directory.service';
import { Outbox } from '../../platform/events';
import { PrismaService } from '../../platform/prisma.service';
import { AppError } from '../../platform/problem';
import { ApprovalPoliciesService } from './approval-policies.service';
import { approversOf } from './assignee-finder';
import { DelegationsService } from './delegations.service';
import { isOwn, notOwnedBy } from './own-request';
import { StepsService } from './steps.service';
import { closedTo, rulesFor } from './subjects';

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

/** A step that waits for a decision, for telling people about it. */
export interface WaitingStep {
  subjectType: ApprovalSubjectType;
  summary: string;
  assigneeId: string;
  /** Everyone who can decide on it. `inPlaceOf` is the name of the assignee, for a stand-in. */
  deciders: { userId: string; inPlaceOf: string | null }[];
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
    private readonly steps: StepsService,
    private readonly delegations: DelegationsService,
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
      data: chain.map(({ kind, escalateAfterHours }, index) => ({
        companyId,
        requestId: request.id,
        position: index + 1,
        kind,
        escalateAfterHours,
      })),
    });
    await this.steps.advance(tx, request, today);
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
      const step = await this.steps.lock(tx, companyId, stepId);
      if (!step) throw AppError.notFound('The approval step');
      const { request, assignee } = step;
      if (!assignee || !(await this.mayDecide(tx, actor, stepId))) throw AppError.forbidden();
      // Whoever stands in for the assignee may be the one who asked.
      if (isOwn(request, assignee) || isOwn(request, colleagueOf(actor))) {
        throw new AppError(403, 'own_request', 'Someone else has to decide on your own request');
      }
      if (step.status !== 'waiting') {
        throw AppError.conflict('step_not_waiting', 'This has been decided or withdrawn already');
      }
      // Two steps are meant to be two people, also when one stands in for the other.
      if ((await approversOf(tx, request)).has(userId)) {
        throw new AppError(
          403,
          'already_approved',
          'You approved an earlier step, so someone else has to decide on this one',
        );
      }

      const approved = input.decision === 'approve';
      await tx.approvalStep.update({
        where: { id: step.id },
        data: {
          status: approved ? 'approved' : 'rejected',
          decidedAt: this.clock.now(),
          decidedBy: userId,
          comment: input.comment || null,
        },
      });
      if (approved && (await this.steps.advance(tx, request, today))) return;

      const outcome = approved ? 'approved' : 'rejected';
      const { id: requestId, subjectType, subjectId, requestedBy } = request;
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
   * Whether the subject waits for this person, or for someone they stand in for. For the
   * module that owns it: an approver of a pay change sees the amounts in it, but only for as
   * long as this is true.
   */
  async isWaitingFor(
    actor: UserActor,
    subjectType: ApprovalSubjectType,
    subjectId: string,
  ): Promise<boolean> {
    const db = this.prisma.client;
    if (!(await this.isUsable(db, actor))) return false;
    const where = {
      AND: [await this.waitingFor(db, actor), { request: { subjectType, subjectId } }],
    };
    return (await db.approvalStep.count({ where })) > 0;
  }

  /**
   * The people who can decide on a step right now. Null when it does not wait any more. Does not
   * check who is asking, so do not show it to anyone but them.
   */
  async whoDecides(companyId: string, stepId: string, today: Day): Promise<WaitingStep | null> {
    const db = this.prisma.client;
    const step = await db.approvalStep.findFirst({
      where: { companyId, id: stepId, status: 'waiting' },
      include: { request: true },
    });
    if (!step?.assigneeId) return null;
    const { request, assigneeId } = step;
    const subjectType = request.subjectType as ApprovalSubjectType;

    const delegates = await this.delegations.delegatesOf(
      db,
      companyId,
      assigneeId,
      subjectType,
      today,
    );
    const candidates = [...new Set([assigneeId, ...delegates])];
    const accounts = await this.directory.accounts(db, companyId, candidates);
    const usable = await this.directory.usableAmong(db, companyId, candidates, today);
    const approvers = await approversOf(db, request);
    // The second approval of a payroll run needs the role, also from someone who stands in.
    const { required } = rulesFor(subjectType);
    const holders =
      required?.kind === step.kind &&
      (await this.directory.holdersOf(db, companyId, required.kind, today));

    const deciders = candidates.filter(
      (userId) =>
        // Someone who has left has nothing left to give.
        usable.has(assigneeId) &&
        usable.has(userId) &&
        !isOwn(request, accounts.get(userId)!) &&
        !approvers.has(userId) &&
        (!holders || holders.some((holder) => holder.userId === userId)),
    );
    const assignee = accounts.get(assigneeId)!.name;
    return {
      subjectType,
      summary: request.summary,
      assigneeId,
      deciders: deciders.map((userId) => ({
        userId,
        inPlaceOf: userId === assigneeId ? null : assignee,
      })),
    };
  }

  /** What a request is about, in the words of the module that started it. */
  async summaryOf(companyId: string, requestId: string): Promise<string> {
    const { summary } = await this.prisma.client.approvalRequest.findUniqueOrThrow({
      where: { companyId_id: { companyId, id: requestId } },
      select: { summary: true },
    });
    return summary;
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
    return requests.map((request) => ({ request, stepId: null, assigneeId: null }));
  }

  private async assigned(
    actor: UserActor,
    box: 'waiting' | 'done',
    cursor: string | undefined,
    take: number,
  ) {
    // These are about other people, and someone who has left has no business with them.
    const db = this.prisma.client;
    if (!(await this.isUsable(db, actor))) return [];
    const { companyId, userId } = actor;
    const waiting = box === 'waiting';
    const steps = await db.approvalStep.findMany({
      where: waiting
        ? { AND: [await this.waitingFor(db, actor), { id: { gt: cursor } }] }
        : {
            companyId,
            // Also what a colleague decided for them, so that they can catch up afterwards.
            OR: [{ decidedBy: userId }, { assigneeId: userId }],
            status: { in: ['approved', 'rejected'] },
            id: { lt: cursor },
          },
      orderBy: { id: waiting ? 'asc' : 'desc' },
      take,
      include: { request: { include: withSteps } },
    });
    return steps.map(({ id, request, assigneeId }) => ({ request, stepId: id, assigneeId }));
  }

  /**
   * A comment can say something about pay, and an approver sees pay only while a request waits
   * for them. So with `isOver` they get no comments but their own. Someone whose delegate
   * decided can see who it was and what came out, but not the words.
   */
  private async describe(
    { companyId, userId }: UserActor,
    rows: { request: RequestWithSteps; stepId: string | null; assigneeId: string | null }[],
    isOver: boolean,
  ): Promise<Approval[]> {
    const accounts = await this.directory.accounts(
      this.prisma.client,
      companyId,
      rows.flatMap(({ request }) => [
        request.requestedBy,
        ...request.steps.flatMap((step) =>
          [step.assigneeId, step.decidedBy, step.escalatedFrom].filter((id) => id !== null),
        ),
      ]),
    );
    const person = (id: string) => ({ id, name: accounts.get(id)!.name });
    const anyone = (id: string | null) => (id === null ? null : person(id));
    return rows.map(({ request, stepId, assigneeId }) => ({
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
        assignee: anyone(step.assigneeId),
        escalatedFrom: anyone(step.escalatedFrom),
        dueAt: (step.status === 'waiting' && step.dueAt?.toISOString()) || null,
        decidedAt: step.decidedAt?.toISOString() ?? null,
        decidedBy: anyone(step.decidedBy),
        ...(!isOver || step.decidedBy === userId ? { comment: step.comment } : {}),
      })),
      stepId,
      onBehalfOf: assigneeId === userId ? null : anyone(assigneeId),
    }));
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
   * The steps of someone, and of the people who let them decide in their place today.
   *
   * Having been asked is enough, even when someone has a different job by now. Only a role that
   * the subject insists on has to be there on the day of the decision too, for whoever decides.
   */
  private async openTo(
    db: Db,
    { companyId, userId, roles, today }: UserActor,
  ): Promise<Prisma.ApprovalStepWhereInput> {
    const delegators = await this.delegations.delegatorsOf(db, companyId, userId, today);
    return {
      companyId,
      OR: [
        { assigneeId: userId },
        ...delegators.map(({ userId: assigneeId, subjectType }) => ({
          assigneeId,
          request: { subjectType: subjectType ?? undefined },
        })),
      ],
      NOT: closedTo(roles),
    };
  }

  /**
   * Leaves out their own requests, which can wait for someone they stand in for. Also the ones
   * where they approved a step already, which can happen when several people chose the same
   * delegate. Their part in those is over, and so is what they may see.
   */
  private async waitingFor(db: Db, actor: UserActor): Promise<Prisma.ApprovalStepWhereInput> {
    const { userId } = actor;
    const approved: Prisma.ApprovalStepWhereInput = {
      status: 'approved',
      OR: [{ decidedBy: userId }, { assigneeId: userId }],
    };
    return {
      AND: [
        await this.openTo(db, actor),
        {
          status: 'waiting',
          request: { AND: [{ steps: { none: approved } }, notOwnedBy(colleagueOf(actor))] },
        },
      ],
    };
  }

  private async mayDecide(db: Db, actor: UserActor, stepId: string): Promise<boolean> {
    if (!(await this.isUsable(db, actor))) return false;
    const where = { AND: [{ id: stepId }, await this.openTo(db, actor)] };
    return (await db.approvalStep.count({ where })) > 0;
  }

  private isUsable(db: Db, { companyId, userId, today }: UserActor): Promise<boolean> {
    return this.directory.isUsable(db, companyId, userId, today);
  }
}

const colleagueOf = ({ userId, employeeId }: UserActor): Colleague => ({
  userId,
  employeeId: employeeId ?? null,
});
