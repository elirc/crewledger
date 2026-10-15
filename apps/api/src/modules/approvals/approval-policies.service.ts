import { Injectable } from '@nestjs/common';
import {
  approvalPolicyStepSchema,
  type ApprovalFacts,
  type ApprovalPolicyDetails,
  type ApprovalPolicyStep,
  type ApprovalSubjectType,
  type SaveApprovalPolicy,
} from '@crewledger/contracts';
import type { Db } from '@crewledger/db';
import { AccessService } from '../../platform/access.service';
import type { UserActor } from '../../platform/actor';
import { PrismaService } from '../../platform/prisma.service';
import { AppError } from '../../platform/problem';
import { rulesFor } from './subjects';

const stepsSchema = approvalPolicyStepSchema.array();

@Injectable()
export class ApprovalPoliciesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
  ) {}

  async read(actor: UserActor, subjectType: ApprovalSubjectType): Promise<ApprovalPolicyDetails> {
    this.access.assertCompany(actor, 'approval_policy.update');
    const own = await this.find(this.prisma.client, actor.companyId, subjectType);
    const { defaultSteps } = rulesFor(subjectType);
    return {
      subjectType,
      active: own?.active ?? false,
      steps: own?.steps ?? defaultSteps,
      defaultSteps,
    };
  }

  /** Requests that are already on their way keep the chain they started with. */
  async save(
    actor: UserActor,
    subjectType: ApprovalSubjectType,
    { active, steps }: SaveApprovalPolicy,
  ): Promise<ApprovalPolicyDetails> {
    this.access.assertCompany(actor, 'approval_policy.update');
    const { required, defaultSteps } = rulesFor(subjectType);
    if (required && !steps.some(({ kind, when }) => kind === required.kind && !when)) {
      const { message } = required;
      throw AppError.invalid('step_required', message, [{ path: 'steps', message }]);
    }
    const { companyId } = actor;
    await this.prisma.transaction(async (tx) => {
      const { id } = await tx.approvalPolicy.upsert({
        where: { companyId_subjectType: { companyId, subjectType } },
        create: { companyId, subjectType, active, steps },
        update: { active, steps },
      });
      await tx.auditEntry.create({
        data: {
          companyId,
          actorId: actor.userId,
          actorType: actor.type,
          action: 'approval_policy.updated',
          targetType: 'approval_policy',
          targetId: id,
          details: { subjectType, active, steps },
        },
      });
    });
    return { subjectType, active, steps, defaultSteps };
  }

  /** The steps that a new request has to pass, in order. There is always at least one. */
  async chainFor(
    tx: Db,
    companyId: string,
    subjectType: ApprovalSubjectType,
    facts: ApprovalFacts,
  ): Promise<ApprovalPolicyStep[]> {
    const own = await this.find(tx, companyId, subjectType);
    const steps = own?.active ? own.steps : rulesFor(subjectType).defaultSteps;
    return steps.filter(({ when }) => {
      if (!when) return true;
      // One approval too many does less harm than one too few.
      const fact = facts[when.fact];
      return fact === undefined || fact > when.above;
    });
  }

  private async find(db: Db, companyId: string, subjectType: ApprovalSubjectType) {
    const row = await db.approvalPolicy.findUnique({
      where: { companyId_subjectType: { companyId, subjectType } },
    });
    return row && { active: row.active, steps: stepsSchema.parse(row.steps) };
  }
}
