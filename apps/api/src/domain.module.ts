import { Module } from '@nestjs/common';

/** Every domain module, in one place. The API and the worker both load it. */
@Module({ imports: [] })
export class DomainModule {}
