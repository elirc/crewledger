import { Body, Controller, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import {
  createDepartmentSchema,
  idSchema,
  moveDepartmentSchema,
  renameDepartmentSchema,
  type CreateDepartment,
  type DepartmentTree,
  type MoveDepartment,
  type RenameDepartment,
} from '@crewledger/contracts';
import { Allow, CurrentUser, type UserActor } from '../../platform/actor';
import { zod } from '../../platform/validation';
import { OrgService } from './org.service';

@Controller('api/app/org')
@Allow('user')
export class OrgController {
  constructor(private readonly org: OrgService) {}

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
}
