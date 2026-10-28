import { Body, Controller, Get, Param, Post, Put } from '@nestjs/common';
import {
  adjustLeaveSchema,
  createLeaveTypeSchema,
  idSchema,
  updateLeaveTypeSchema,
  type AdjustLeave,
  type CreateLeaveType,
  type LeaveBalances,
  type LeaveTypeDetails,
  type UpdateLeaveType,
} from '@crewledger/contracts';
import { Allow, CurrentUser, type UserActor } from '../../platform/actor';
import { zod } from '../../platform/validation';
import { BalancesService } from './balances.service';
import { LeaveTypesService } from './leave-types.service';

@Controller('api/app')
@Allow('user')
export class LeaveController {
  constructor(
    private readonly balances: BalancesService,
    private readonly types: LeaveTypesService,
  ) {}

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

  @Get('employees/:id/leave-balances')
  listBalances(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
  ): Promise<LeaveBalances> {
    return this.balances.list(actor, id);
  }

  @Post('employees/:id/leave-adjustments')
  adjust(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
    @Body(zod(adjustLeaveSchema)) body: AdjustLeave,
  ): Promise<LeaveBalances> {
    return this.balances.adjust(actor, id, body);
  }
}
