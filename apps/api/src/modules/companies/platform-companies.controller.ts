import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  createCompanySchema,
  idSchema,
  platformCompanyQuerySchema,
  type CreateCompany,
  type Page,
  type PlatformCompany,
  type PlatformCompanyQuery,
} from '@crewledger/contracts';
import { Allow, CurrentSystemAdmin, type SystemActor } from '../../platform/actor';
import { zod } from '../../platform/validation';
import { PlatformCompaniesService } from './platform-companies.service';

/** For system administrators only. Nothing here may say who works at a company. */
@Controller('api/app/platform/companies')
@Allow('system')
export class PlatformCompaniesController {
  constructor(private readonly companies: PlatformCompaniesService) {}

  @Get()
  list(
    @CurrentSystemAdmin() actor: SystemActor,
    @Query(zod(platformCompanyQuerySchema)) query: PlatformCompanyQuery,
  ): Promise<Page<PlatformCompany>> {
    return this.companies.list(actor, query);
  }

  @Post()
  create(
    @CurrentSystemAdmin() actor: SystemActor,
    @Body(zod(createCompanySchema)) body: CreateCompany,
  ): Promise<PlatformCompany> {
    return this.companies.create(actor, body);
  }

  @Post(':id/suspend')
  @HttpCode(200)
  suspend(
    @CurrentSystemAdmin() actor: SystemActor,
    @Param('id', zod(idSchema)) id: string,
  ): Promise<PlatformCompany> {
    return this.companies.setStatus(actor, id, 'suspended');
  }

  @Post(':id/reactivate')
  @HttpCode(200)
  reactivate(
    @CurrentSystemAdmin() actor: SystemActor,
    @Param('id', zod(idSchema)) id: string,
  ): Promise<PlatformCompany> {
    return this.companies.setStatus(actor, id, 'active');
  }
}
