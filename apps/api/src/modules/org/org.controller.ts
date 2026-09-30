import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import {
  createDepartmentSchema,
  createPositionSchema,
  idSchema,
  moveDepartmentSchema,
  orgChartQuerySchema,
  renameDepartmentSchema,
  renamePositionSchema,
  type CreateDepartment,
  type CreatePosition,
  type DepartmentTree,
  type MoveDepartment,
  type OrgChartLevel,
  type OrgChartQuery,
  type PositionList,
  type RenameDepartment,
  type RenamePosition,
} from '@crewledger/contracts';
import { Allow, CurrentUser, type UserActor } from '../../platform/actor';
import { zod } from '../../platform/validation';
import { OrgChartService } from './org-chart.service';
import { OrgService } from './org.service';

@Controller('api/app/org')
@Allow('user')
export class OrgController {
  constructor(
    private readonly org: OrgService,
    private readonly chart: OrgChartService,
  ) {}

  @Get('chart')
  async chartLevel(
    @CurrentUser() actor: UserActor,
    @Query(zod(orgChartQuerySchema)) query: OrgChartQuery,
  ): Promise<OrgChartLevel> {
    return { items: await this.chart.level(actor, query.managerId) };
  }

  @Get('departments')
  async departments(@CurrentUser() actor: UserActor): Promise<DepartmentTree> {
    return { items: await this.org.departmentTree(actor) };
  }

  @Post('departments')
  createDepartment(
    @CurrentUser() actor: UserActor,
    @Body(zod(createDepartmentSchema)) body: CreateDepartment,
  ) {
    return this.org.createDepartment(actor, body);
  }

  @Patch('departments/:id')
  renameDepartment(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
    @Body(zod(renameDepartmentSchema)) body: RenameDepartment,
  ) {
    return this.org.renameDepartment(actor, id, body.name);
  }

  @Post('departments/:id/move')
  @HttpCode(200)
  moveDepartment(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
    @Body(zod(moveDepartmentSchema)) body: MoveDepartment,
  ) {
    return this.org.moveDepartment(actor, id, body.parentId);
  }

  @Post('departments/:id/archive')
  @HttpCode(204)
  async archiveDepartment(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
  ): Promise<void> {
    await this.org.archiveDepartment(actor, id);
  }

  @Get('positions')
  async positions(@CurrentUser() actor: UserActor): Promise<PositionList> {
    return { items: await this.org.positions(actor) };
  }

  @Post('positions')
  createPosition(
    @CurrentUser() actor: UserActor,
    @Body(zod(createPositionSchema)) body: CreatePosition,
  ) {
    return this.org.createPosition(actor, body);
  }

  @Patch('positions/:id')
  renamePosition(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
    @Body(zod(renamePositionSchema)) body: RenamePosition,
  ) {
    return this.org.renamePosition(actor, id, body.title);
  }

  @Post('positions/:id/archive')
  @HttpCode(204)
  async archivePosition(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
  ): Promise<void> {
    await this.org.archivePosition(actor, id);
  }
}
