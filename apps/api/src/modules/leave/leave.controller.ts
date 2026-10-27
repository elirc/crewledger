import { Body, Controller, Get, Param, Post, Put } from '@nestjs/common';
import {
  createLeaveTypeSchema,
  idSchema,
  updateLeaveTypeSchema,
  type CreateLeaveType,
  type LeaveTypeDetails,
  type UpdateLeaveType,
} from '@crewledger/contracts';
import { Allow, CurrentUser, type UserActor } from '../../platform/actor';
import { zod } from '../../platform/validation';
import { LeaveTypesService } from './leave-types.service';

@Controller('api/app')
@Allow('user')
export class LeaveController {
  constructor(private readonly types: LeaveTypesService) {}

  @Get('leave-types')
  async listTypes(@CurrentUser() actor: UserActor): Promise<{ items: LeaveTypeDetails[] }> {
    return { items: await this.types.list(actor) };
  }

  @Post('leave-types')
  createType(
    @CurrentUser() actor: UserActor,
    @Body(zod(createLeaveTypeSchema)) body: CreateLeaveType,
  ): Promise<LeaveTypeDetails> {
    return this.types.create(actor, body);
  }

  @Put('leave-types/:id')
  updateType(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
    @Body(zod(updateLeaveTypeSchema)) body: UpdateLeaveType,
  ): Promise<LeaveTypeDetails> {
    return this.types.update(actor, id, body);
  }
}
