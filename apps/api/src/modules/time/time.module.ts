import { Module } from '@nestjs/common';
import { ApprovalsModule } from '../approvals';
import { CompaniesModule } from '../companies';
import { PeopleModule } from '../people';
import { TimeConsumer } from './time.consumer';
import { TimesheetsController } from './timesheets.controller';
import { TimesheetsService } from './timesheets.service';

@Module({
  imports: [ApprovalsModule, CompaniesModule, PeopleModule],
  controllers: [TimesheetsController],
  providers: [TimeConsumer, TimesheetsService],
})
export class TimeModule {}
