import { Module } from '@nestjs/common';
import { AuditModule } from '../audit';
import { CompaniesModule } from '../companies';
import { PaySchedulesController } from './pay-schedules.controller';
import { PaySchedulesService } from './pay-schedules.service';
import { PeriodsJob } from './periods.job';

@Module({
  imports: [AuditModule, CompaniesModule],
  controllers: [PaySchedulesController],
  providers: [PaySchedulesService, PeriodsJob],
})
export class PayrollModule {}
