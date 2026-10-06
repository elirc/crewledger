import { Module } from '@nestjs/common';
import { CalendarService } from './calendar.service';
import { CompaniesService } from './companies.service';
import { CompanyController } from './company.controller';
import { HolidaysController } from './holidays.controller';
import { PlatformCompaniesController } from './platform-companies.controller';
import { PlatformCompaniesService } from './platform-companies.service';

@Module({
  controllers: [CompanyController, HolidaysController, PlatformCompaniesController],
  providers: [CalendarService, CompaniesService, PlatformCompaniesService],
  exports: [CalendarService, CompaniesService],
})
export class CompaniesModule {}
