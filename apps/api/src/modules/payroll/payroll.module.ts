import { Module } from '@nestjs/common';
import { AuditModule } from '../audit';
import { CompaniesModule } from '../companies';
import { PeopleModule } from '../people';
import { PayDetailsController } from './pay-details.controller';
import { PayDetailsService } from './pay-details.service';
import { PaySchedulesController } from './pay-schedules.controller';
import { PaySchedulesService } from './pay-schedules.service';
import { PeriodsJob } from './periods.job';
import { PayrollRunsController } from './runs.controller';
import { PayrollRunsService } from './runs.service';
import { ScheduleAssignmentsService } from './schedule-assignments.service';

@Module({
  imports: [AuditModule, CompaniesModule, PeopleModule],
  controllers: [PayDetailsController, PayrollRunsController, PaySchedulesController],
  providers: [
    PayDetailsService,
    PayrollRunsService,
    PaySchedulesService,
    PeriodsJob,
    ScheduleAssignmentsService,
  ],
})
export class PayrollModule {}
