import { Module } from '@nestjs/common';
import { DomainModule } from './domain.module';
import { HealthController } from './platform/health.controller';
import { PlatformModule } from './platform/platform.module';

@Module({ imports: [PlatformModule, DomainModule], controllers: [HealthController] })
export class AppModule {}
