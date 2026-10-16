import { Controller, Get, Query } from '@nestjs/common';
import {
  auditQuerySchema,
  type AuditLogEntry,
  type AuditQuery,
  type Page,
} from '@crewledger/contracts';
import { Allow, CurrentUser, type UserActor } from '../../platform/actor';
import { zod } from '../../platform/validation';
import { AuditService } from './audit.service';

@Controller('api/app/audit')
@Allow('user')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  list(
    @CurrentUser() actor: UserActor,
    @Query(zod(auditQuerySchema)) query: AuditQuery,
  ): Promise<Page<AuditLogEntry>> {
    return this.audit.list(actor, query);
  }
}
