import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import {
  approvalSubjectTypeSchema,
  saveApprovalPolicySchema,
  type ApprovalPolicyDetails,
  type ApprovalSubjectType,
  type SaveApprovalPolicy,
} from '@crewledger/contracts';
import { Allow, CurrentUser, type UserActor } from '../../platform/actor';
import { zod } from '../../platform/validation';
import { ApprovalPoliciesService } from './approval-policies.service';

@Controller('api/app/approval-policies/:subjectType')
@Allow('user')
export class ApprovalPoliciesController {
  constructor(private readonly policies: ApprovalPoliciesService) {}

  @Get()
  read(
    @CurrentUser() actor: UserActor,
    @Param('subjectType', zod(approvalSubjectTypeSchema)) subjectType: ApprovalSubjectType,
  ): Promise<ApprovalPolicyDetails> {
    return this.policies.read(actor, subjectType);
  }

  @Put()
  save(
    @CurrentUser() actor: UserActor,
    @Param('subjectType', zod(approvalSubjectTypeSchema)) subjectType: ApprovalSubjectType,
    @Body(zod(saveApprovalPolicySchema)) body: SaveApprovalPolicy,
  ): Promise<ApprovalPolicyDetails> {
    return this.policies.save(actor, subjectType, body);
  }
}
