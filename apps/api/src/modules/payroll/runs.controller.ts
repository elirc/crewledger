import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  createPayrollRunSchema,
  idSchema,
  payrollRunQuerySchema,
  type CreatePayrollRun,
  type Page,
  type PayrollRunQuery,
  type PayrollRunSummary,
} from '@crewledger/contracts';
import { Allow, CurrentUser, type UserActor } from '../../platform/actor';
import { zod } from '../../platform/validation';
import { PayrollRunsService } from './runs.service';

@Controller('api/app/payroll-runs')
@Allow('user')
export class PayrollRunsController {
  constructor(private readonly runs: PayrollRunsService) {}

  @Get()
  list(
    @CurrentUser() actor: UserActor,
    @Query(zod(payrollRunQuerySchema)) query: PayrollRunQuery,
  ): Promise<Page<PayrollRunSummary>> {
    return this.runs.list(actor, query);
  }

  @Post()
  create(
    @CurrentUser() actor: UserActor,
    @Body(zod(createPayrollRunSchema)) body: CreatePayrollRun,
  ): Promise<PayrollRunSummary> {
    return this.runs.create(actor, body);
  }

  @Get(':id')
  read(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
  ): Promise<PayrollRunSummary> {
    return this.runs.read(actor, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
  ): Promise<PayrollRunSummary> {
    return this.runs.cancel(actor, id);
  }
}
