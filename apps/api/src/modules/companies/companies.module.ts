import { Module } from '@nestjs/common';
import { CompaniesService } from './companies.service';
import { CompanyController } from './company.controller';
import { PlatformCompaniesController } from './platform-companies.controller';
import { PlatformCompaniesService } from './platform-companies.service';

@Module({
  controllers: [CompanyController, PlatformCompaniesController],
  providers: [CompaniesService, PlatformCompaniesService],
  exports: [CompaniesService],
})
export class CompaniesModule {}
