import { Body, Controller, Get, Param, Put, Query } from '@nestjs/common';
import {
  assignRolesSchema,
  idSchema,
  userListQuerySchema,
  type AssignRoles,
  type CompanyUser,
  type Page,
  type UserListQuery,
} from '@crewledger/contracts';
import { Allow, CurrentUser, type UserActor } from '../../platform/actor';
import { zod } from '../../platform/validation';
import { UsersService } from './users.service';

@Controller('api/app/users')
@Allow('user')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  list(
    @CurrentUser() actor: UserActor,
    @Query(zod(userListQuerySchema)) query: UserListQuery,
  ): Promise<Page<CompanyUser>> {
    return this.users.list(actor, query);
  }

  @Put(':id/roles')
  assignRoles(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
    @Body(zod(assignRolesSchema)) body: AssignRoles,
  ): Promise<CompanyUser> {
    return this.users.assignRoles(actor, id, body);
  }
}
