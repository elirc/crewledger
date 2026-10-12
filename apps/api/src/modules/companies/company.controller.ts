import { Body, Controller, Get, Patch } from '@nestjs/common';
import {
  updateCompanySchema,
  type CompanyDetails,
  type TimeZoneList,
  type UpdateCompany,
} from '@crewledger/contracts';
import { Allow, CurrentUser, type UserActor } from '../../platform/actor';
import { zod } from '../../platform/validation';
import { CompaniesService } from './companies.service';

/** The company of the person who is signed in. There is no ID to get wrong. */
@Controller('api/app/company')
@Allow('user')
export class CompanyController {
  constructor(private readonly companies: CompaniesService) {}

  @Get()
  read(@CurrentUser() actor: UserActor): Promise<CompanyDetails> {
    return this.companies.read(actor);
  }

  @Get('time-zones')
  async timeZones(@CurrentUser() actor: UserActor): Promise<TimeZoneList> {
    return { items: await this.companies.timeZones(actor) };
  }

  @Patch()
  update(
    @CurrentUser() actor: UserActor,
    @Body(zod(updateCompanySchema)) change: UpdateCompany,
  ): Promise<CompanyDetails> {
    return this.companies.update(actor, change);
  }
}
