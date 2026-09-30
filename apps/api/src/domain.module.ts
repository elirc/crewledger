import { Module } from '@nestjs/common';
import { CompaniesModule } from './modules/companies';
import { IdentityModule } from './modules/identity';
import { IntegrationsModule } from './modules/integrations';

/** Every domain module, in one place. The API and the worker both load it. */
@Module({ imports: [CompaniesModule, IdentityModule, IntegrationsModule] })
export class DomainModule {}
