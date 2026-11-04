import { Module } from '@nestjs/common';
import { ApprovalsModule } from '../approvals';
import { AuditModule } from '../audit';
import { CompaniesModule } from '../companies';
import { PeopleModule } from '../people';
import { AccrualJob } from './accrual.job';
import { BalancesService } from './balances.service';
import { LeaveConsumer } from './leave.consumer';
import { LeaveController } from './leave.controller';
import { LeaveService } from './leave.service';
import { LeaveTypesService } from './leave-types.service';
import { RequestsController } from './requests.controller';
import { RequestsService } from './requests.service';
import { WorkdaysService } from './workdays.service';

@Module({
  imports: [ApprovalsModule, AuditModule, CompaniesModule, PeopleModule],
  controllers: [LeaveController, RequestsController],
  providers: [
    AccrualJob,
    BalancesService,
    LeaveConsumer,
    LeaveService,
    LeaveTypesService,
    RequestsService,
    WorkdaysService,
  ],
  exports: [LeaveService],
})
export class LeaveModule {}
