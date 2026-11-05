import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import type { TimesheetDetails, TimesheetList } from '@crewledger/contracts';
import { Allow, CurrentUser, type UserActor } from '../../platform/actor';
import { TimesheetsService } from './timesheets.service';
import {
  parseListQuery,
  parseSaveTimesheet,
  parseSubmitTimesheet,
  parseWeekParams,
} from './validators';

/** `:week` is any day of the week. */
@Controller('api/app/timesheets')
@Allow('user')
export class TimesheetsController {
  constructor(private readonly timesheets: TimesheetsService) {}

  @Get()
  list(@CurrentUser() actor: UserActor, @Query() query: unknown): Promise<TimesheetList> {
    return this.timesheets.list(actor, parseListQuery(query));
  }

  @Get(':employeeId/:week')
  read(
    @CurrentUser() actor: UserActor,
    @Param() params: Record<string, string>,
  ): Promise<TimesheetDetails> {
    const { employeeId, day } = parseWeekParams(params);
    return this.timesheets.read(actor, employeeId, day);
  }

  @Put(':employeeId/:week')
  save(
    @CurrentUser() actor: UserActor,
    @Param() params: Record<string, string>,
    @Body() body: unknown,
  ): Promise<TimesheetDetails> {
    const { employeeId, day } = parseWeekParams(params);
    return this.timesheets.save(actor, employeeId, day, parseSaveTimesheet(body));
  }

  @Post(':employeeId/:week/submit')
  @HttpCode(200)
  submit(
    @CurrentUser() actor: UserActor,
    @Param() params: Record<string, string>,
    @Body() body: unknown,
  ): Promise<TimesheetDetails> {
    const { employeeId, day } = parseWeekParams(params);
    return this.timesheets.submit(actor, employeeId, day, parseSubmitTimesheet(body));
  }

  @Post(':employeeId/:week/recall')
  @HttpCode(200)
  recall(
    @CurrentUser() actor: UserActor,
    @Param() params: Record<string, string>,
  ): Promise<TimesheetDetails> {
    const { employeeId, day } = parseWeekParams(params);
    return this.timesheets.recall(actor, employeeId, day);
  }
}
