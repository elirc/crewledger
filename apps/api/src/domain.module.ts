import { Module } from '@nestjs/common';
import { IdentityModule } from './modules/identity';

/** Every domain module, in one place. The API and the worker both load it. */
@Module({ imports: [IdentityModule] })
export class DomainModule {}
