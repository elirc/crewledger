import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  approvalQuerySchema,
  decideApprovalSchema,
  idSchema,
  type ApprovalPage,
  type ApprovalQuery,
  type DecideApproval,
} from '@crewledger/contracts';
import { Allow, CurrentUser, type UserActor } from '../../platform/actor';
import { zod } from '../../platform/validation';
import { ApprovalsService } from './approvals.service';

/** Nothing here asks for a permission, because deciding does not come from a role. */
@Controller('api/app/approvals')
@Allow('user')
export class ApprovalsController {
  constructor(private readonly approvals: ApprovalsService) {}

  @Get()
  list(
    @CurrentUser() actor: UserActor,
    @Query(zod(approvalQuerySchema)) query: ApprovalQuery,
  ): Promise<ApprovalPage> {
    return this.approvals.list(actor, query);
  }

  @Post(':stepId/decide')
  @HttpCode(204)
  decide(
    @CurrentUser() actor: UserActor,
    @Param('stepId', zod(idSchema)) stepId: string,
    @Body(zod(decideApprovalSchema)) body: DecideApproval,
  ): Promise<void> {
    return this.approvals.decide(actor, stepId, body);
  }
}
