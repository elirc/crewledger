import { Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  checklistQuerySchema,
  idSchema,
  type ChecklistDetails,
  type ChecklistList,
  type ChecklistQuery,
  type Page,
} from '@crewledger/contracts';
import { Allow, CurrentUser, type UserActor } from '../../platform/actor';
import { zod } from '../../platform/validation';
import { ChecklistsService } from './checklists.service';

@Controller('api/app')
@Allow('user')
export class ChecklistsController {
  constructor(private readonly checklists: ChecklistsService) {}

  @Get('checklists')
  list(
    @CurrentUser() actor: UserActor,
    @Query(zod(checklistQuerySchema)) query: ChecklistQuery,
  ): Promise<Page<ChecklistDetails>> {
    return this.checklists.list(actor, query);
  }

  @Get('employees/:id/checklists')
  async ofEmployee(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
  ): Promise<ChecklistList> {
    return { items: await this.checklists.ofEmployee(actor, id) };
  }

  @Post('checklist-tasks/:id/complete')
  @HttpCode(200)
  complete(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
  ): Promise<ChecklistDetails> {
    return this.checklists.complete(actor, id);
  }

  @Post('checklist-tasks/:id/reopen')
  @HttpCode(200)
  reopen(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
  ): Promise<ChecklistDetails> {
    return this.checklists.reopen(actor, id);
  }
}
