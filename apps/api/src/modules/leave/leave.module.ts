import { Module } from '@nestjs/common';
import { AuditModule } from '../audit';
import { CompaniesModule } from '../companies';
import { LeaveConsumer } from './leave.consumer';
import { LeaveController } from './leave.controller';
import { LeaveTypesService } from './leave-types.service';

@Module({
  imports: [AuditModule, CompaniesModule],
  controllers: [LeaveController],
  providers: [LeaveConsumer, LeaveTypesService],
})
export class LeaveModule {}
