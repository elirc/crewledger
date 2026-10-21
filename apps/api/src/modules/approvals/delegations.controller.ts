import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import {
  createApprovalDelegationSchema,
  idSchema,
  type ApprovalDelegationDetails,
  type ApprovalDelegationList,
  type CreateApprovalDelegation,
} from '@crewledger/contracts';
import { Allow, CurrentUser, type UserActor } from '../../platform/actor';
import { zod } from '../../platform/validation';
import { DelegationsService } from './delegations.service';

@Controller('api/app/approval-delegations')
@Allow('user')
export class DelegationsController {
  constructor(private readonly delegations: DelegationsService) {}

  @Get()
  async list(@CurrentUser() actor: UserActor): Promise<ApprovalDelegationList> {
    return { items: await this.delegations.list(actor) };
  }

  @Post()
  create(
    @CurrentUser() actor: UserActor,
    @Body(zod(createApprovalDelegationSchema)) body: CreateApprovalDelegation,
  ): Promise<ApprovalDelegationDetails> {
    return this.delegations.create(actor, body);
  }

  @Delete(':id')
  @HttpCode(204)
  revoke(@CurrentUser() actor: UserActor, @Param('id', zod(idSchema)) id: string): Promise<void> {
    return this.delegations.revoke(actor, id);
  }
}
