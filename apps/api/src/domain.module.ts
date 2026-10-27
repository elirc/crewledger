import { Module } from '@nestjs/common';
import { ApprovalsModule } from './modules/approvals';
import { AuditModule } from './modules/audit';
import { CompaniesModule } from './modules/companies';
import { IdentityModule } from './modules/identity';
import { IntegrationsModule } from './modules/integrations';
import { LeaveModule } from './modules/leave';
import { OrgModule } from './modules/org';
import { PeopleModule } from './modules/people';

/** Every domain module, in one place. The API and the worker both load it. */
@Module({
  imports: [
    ApprovalsModule,
    AuditModule,
    CompaniesModule,
    IdentityModule,
    IntegrationsModule,
    LeaveModule,
    OrgModule,
    PeopleModule,
  ],
})
export class DomainModule {}
