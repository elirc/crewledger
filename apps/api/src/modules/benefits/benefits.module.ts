import { Module } from '@nestjs/common';
import { AuditModule } from '../audit';
import { CompaniesModule } from '../companies';
import { BenefitsController } from './benefits.controller';
import { PlansService } from './plans.service';
import { WindowsService } from './windows.service';

@Module({
  imports: [AuditModule, CompaniesModule],
  controllers: [BenefitsController],
  providers: [PlansService, WindowsService],
})
export class BenefitsModule {}
