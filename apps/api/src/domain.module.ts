import { Module } from '@nestjs/common';
import { CompaniesModule } from './modules/companies';
import { IdentityModule } from './modules/identity';
import { IntegrationsModule } from './modules/integrations';
import { OrgModule } from './modules/org';
import { PeopleModule } from './modules/people';

/** Every domain module, in one place. The API and the worker both load it. */
@Module({ imports: [CompaniesModule, IdentityModule, IntegrationsModule, OrgModule, PeopleModule] })
export class DomainModule {}
