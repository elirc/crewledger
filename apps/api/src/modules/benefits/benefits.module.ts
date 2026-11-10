import { Module } from '@nestjs/common';
import { AuditModule } from '../audit';
import { CompaniesModule } from '../companies';
import { PeopleModule } from '../people';
import { BenefitsController } from './benefits.controller';
import { EnrolmentsController } from './enrolments.controller';
import { EnrolmentsService } from './enrolments.service';
import { PlansService } from './plans.service';
import { WindowsService } from './windows.service';

@Module({
  imports: [AuditModule, CompaniesModule, PeopleModule],
  controllers: [BenefitsController, EnrolmentsController],
  providers: [EnrolmentsService, PlansService, WindowsService],
})
export class BenefitsModule {}
