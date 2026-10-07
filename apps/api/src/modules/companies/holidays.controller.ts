import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import {
  addHolidaySchema,
  calendarChoiceSchema,
  createHolidayCalendarSchema,
  daySchema,
  holidayQuerySchema,
  idSchema,
  type AddHoliday,
  type CalendarChoice,
  type CreateHolidayCalendar,
  type Holiday,
  type HolidayCalendarList,
  type HolidayCalendarSummary,
  type HolidayQuery,
} from '@crewledger/contracts';
import { Allow, CurrentUser, type UserActor } from '../../platform/actor';
import { zod } from '../../platform/validation';
import { CalendarService } from './calendar.service';

@Controller('api/app')
@Allow('user')
export class HolidaysController {
  constructor(private readonly calendars: CalendarService) {}

  /** The days that count for the person who asks: those of the calendar their company uses. */
  @Get('holidays')
  async list(
    @CurrentUser() actor: UserActor,
    @Query(zod(holidayQuerySchema)) { from, to }: HolidayQuery,
  ): Promise<{ items: Holiday[] }> {
    return { items: await this.calendars.list(actor, from, to) };
  }

  @Get('holiday-calendars')
  listCalendars(@CurrentUser() actor: UserActor): Promise<HolidayCalendarList> {
    return this.calendars.calendars(actor);
  }

  @Put('company/holiday-calendar')
  async choose(
    @CurrentUser() actor: UserActor,
    @Body(zod(calendarChoiceSchema)) body: CalendarChoice,
  ): Promise<{ choices: CalendarChoice[] }> {
    return { choices: await this.calendars.choose(actor, body) };
  }

  @Post('holiday-calendars')
  create(
    @CurrentUser() actor: UserActor,
    @Body(zod(createHolidayCalendarSchema)) body: CreateHolidayCalendar,
  ): Promise<HolidayCalendarSummary> {
    return this.calendars.create(actor, body);
  }

  @Get('holiday-calendars/:id/holidays')
  async listOf(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
    @Query(zod(holidayQuerySchema)) { from, to }: HolidayQuery,
  ): Promise<{ items: Holiday[] }> {
    return { items: await this.calendars.holidaysOf(actor, id, from, to) };
  }

  @Post('holiday-calendars/:id/holidays')
  add(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
    @Body(zod(addHolidaySchema)) body: AddHoliday,
  ): Promise<Holiday> {
    return this.calendars.addHoliday(actor, id, body);
  }

  @Delete('holiday-calendars/:id/holidays/:day')
  @HttpCode(204)
  remove(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
    @Param('day', zod(daySchema)) day: string,
  ): Promise<void> {
    return this.calendars.removeHoliday(actor, id, day);
  }
}
