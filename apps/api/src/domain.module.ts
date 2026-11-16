import { Module } from '@nestjs/common';
import { ApprovalsModule } from './modules/approvals';
import { AuditModule } from './modules/audit';
import { CompaniesModule } from './modules/companies';
import { IdentityModule } from './modules/identity';
import { IntegrationsModule } from './modules/integrations';
import { LeaveModule } from './modules/leave';
import { LifecycleModule } from './modules/lifecycle';
import { NotificationsModule } from './modules/notifications';
import { OrgModule } from './modules/org';
import { PayrollModule } from './modules/payroll';
import { PeopleModule } from './modules/people';
import { TimeModule } from './modules/time';

/** Every domain module, in one place. The API and the worker both load it. */
@Module({
  imports: [
    ApprovalsModule,
    AuditModule,
    CompaniesModule,
    IdentityModule,
    IntegrationsModule,
    LeaveModule,
    LifecycleModule,
    NotificationsModule,
    OrgModule,
    PayrollModule,
    PeopleModule,
    TimeModule,
  ],
})
export class DomainModule {}
