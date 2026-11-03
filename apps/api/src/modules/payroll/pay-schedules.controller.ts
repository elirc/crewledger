import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import {
  createPayScheduleSchema,
  idSchema,
  payPeriodQuerySchema,
  updatePayScheduleSchema,
  type CreatePaySchedule,
  type PayPeriodDetails,
  type PayPeriodQuery,
  type PayScheduleDetails,
  type UpdatePaySchedule,
} from '@crewledger/contracts';
import { Allow, CurrentUser, type UserActor } from '../../platform/actor';
import { zod } from '../../platform/validation';
import { PaySchedulesService } from './pay-schedules.service';

@Controller('api/app')
@Allow('user')
export class PaySchedulesController {
  constructor(private readonly schedules: PaySchedulesService) {}

  @Get('pay-schedules')
  async list(@CurrentUser() actor: UserActor): Promise<{ items: PayScheduleDetails[] }> {
    return { items: await this.schedules.list(actor) };
  }

  @Post('pay-schedules')
  create(
    @CurrentUser() actor: UserActor,
    @Body(zod(createPayScheduleSchema)) body: CreatePaySchedule,
  ): Promise<PayScheduleDetails> {
    return this.schedules.create(actor, body);
  }

  @Put('pay-schedules/:id')
  update(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
    @Body(zod(updatePayScheduleSchema)) body: UpdatePaySchedule,
  ): Promise<PayScheduleDetails> {
    return this.schedules.update(actor, id, body);
  }

  @Get('pay-schedules/:id/periods')
  async listPeriods(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
    @Query(zod(payPeriodQuerySchema)) query: PayPeriodQuery,
  ): Promise<{ items: PayPeriodDetails[] }> {
    return { items: await this.schedules.periods(actor, id, query) };
  }
}
