import { Module } from '@nestjs/common';
import { AuditModule } from '../audit';
import { CalendarService } from './calendar.service';
import { CompaniesService } from './companies.service';
import { CompanyController } from './company.controller';
import { HolidaysController } from './holidays.controller';
import { PlatformCompaniesController } from './platform-companies.controller';
import { PlatformCompaniesService } from './platform-companies.service';

@Module({
  imports: [AuditModule],
  controllers: [CompanyController, HolidaysController, PlatformCompaniesController],
  providers: [CalendarService, CompaniesService, PlatformCompaniesService],
  exports: [CalendarService, CompaniesService],
})
export class CompaniesModule {}
