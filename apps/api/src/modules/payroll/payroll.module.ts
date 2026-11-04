import { Module } from '@nestjs/common';
import { AuditModule } from '../audit';
import { CompaniesModule } from '../companies';
import { PeopleModule } from '../people';
import { PaySchedulesController } from './pay-schedules.controller';
import { PaySchedulesService } from './pay-schedules.service';
import { PeriodsJob } from './periods.job';
import { ScheduleAssignmentsService } from './schedule-assignments.service';

@Module({
  imports: [AuditModule, CompaniesModule, PeopleModule],
  controllers: [PaySchedulesController],
  providers: [PaySchedulesService, PeriodsJob, ScheduleAssignmentsService],
})
export class PayrollModule {}
