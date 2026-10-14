import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  asOfQuerySchema,
  historyQuerySchema,
  idSchema,
  jobChangeSchema,
  managerChangeSchema,
  type AsOfQuery,
  type EmployeeAsOf,
  type EmployeeHistory,
  type HistoryQuery,
  type JobChange,
  type ManagerChange,
} from '@crewledger/contracts';
import { Allow, CurrentUser, type UserActor } from '../../platform/actor';
import { zod } from '../../platform/validation';
import { HistoryService } from './history.service';

@Controller('api/app/employees/:id')
@Allow('user')
export class HistoryController {
  constructor(private readonly history: HistoryService) {}

  @Get('history')
  list(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
    @Query(zod(historyQuerySchema)) query: HistoryQuery,
  ): Promise<EmployeeHistory> {
    return this.history.list(actor, id, query.kind);
  }

  @Get('as-of')
  asOf(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
    @Query(zod(asOfQuerySchema)) query: AsOfQuery,
  ): Promise<EmployeeAsOf> {
    return this.history.asOf(actor, id, query.day);
  }

  @Post('job-changes')
  @HttpCode(200)
  changeJob(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
    @Body(zod(jobChangeSchema)) body: JobChange,
  ): Promise<EmployeeHistory> {
    return this.history.changeJob(actor, id, body);
  }

  @Post('manager-changes')
  @HttpCode(200)
  changeManager(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
    @Body(zod(managerChangeSchema)) body: ManagerChange,
  ): Promise<EmployeeHistory> {
    return this.history.changeManager(actor, id, body);
  }
}
