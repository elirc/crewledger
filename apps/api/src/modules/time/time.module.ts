import { Module } from '@nestjs/common';
import { ApprovalsModule } from '../approvals';
import { AuditModule } from '../audit';
import { CompaniesModule } from '../companies';
import { PeopleModule } from '../people';
import { OvertimePoliciesController } from './overtime-policies.controller';
import { OvertimePoliciesService } from './overtime-policies.service';
import { TimeConsumer } from './time.consumer';
import { TimesheetsController } from './timesheets.controller';
import { TimesheetsService } from './timesheets.service';

@Module({
  imports: [ApprovalsModule, AuditModule, CompaniesModule, PeopleModule],
  controllers: [OvertimePoliciesController, TimesheetsController],
  providers: [OvertimePoliciesService, TimeConsumer, TimesheetsService],
})
export class TimeModule {}
