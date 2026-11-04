import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  absenceQuerySchema,
  createLeaveRequestSchema,
  idSchema,
  leaveRequestQuerySchema,
  type Absence,
  type AbsenceQuery,
  type CreateLeaveRequest,
  type LeaveRequestDetails,
  type LeaveRequestPage,
  type LeaveRequestQuery,
} from '@crewledger/contracts';
import { Allow, CurrentUser, type UserActor } from '../../platform/actor';
import { zod } from '../../platform/validation';
import { RequestsService } from './requests.service';

@Controller('api/app')
@Allow('user')
export class RequestsController {
  constructor(private readonly requests: RequestsService) {}

  /** For the person who is signed in. Nobody asks for leave for somebody else. */
  @Post('leave-requests')
  create(
    @CurrentUser() actor: UserActor,
    @Body(zod(createLeaveRequestSchema)) body: CreateLeaveRequest,
  ): Promise<LeaveRequestDetails> {
    return this.requests.create(actor, body);
  }

  @Get('leave-requests')
  list(
    @CurrentUser() actor: UserActor,
    @Query(zod(leaveRequestQuerySchema)) query: LeaveRequestQuery,
  ): Promise<LeaveRequestPage> {
    return this.requests.list(actor, query);
  }

  @Get('leave-requests/:id')
  read(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
  ): Promise<LeaveRequestDetails> {
    return this.requests.read(actor, id);
  }

  @Post('leave-requests/:id/cancel')
  @HttpCode(200)
  cancel(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
  ): Promise<LeaveRequestDetails> {
    return this.requests.cancel(actor, id);
  }

  @Get('team-absences')
  async away(
    @CurrentUser() actor: UserActor,
    @Query(zod(absenceQuerySchema)) query: AbsenceQuery,
  ): Promise<{ items: Absence[] }> {
    return { items: await this.requests.away(actor, query) };
  }
}
