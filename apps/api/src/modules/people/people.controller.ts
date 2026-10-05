import { Controller, Get, Query } from '@nestjs/common';
import {
  employeeListQuerySchema,
  type EmployeeListQuery,
  type EmployeePage,
} from '@crewledger/contracts';
import { Allow, CurrentUser, type UserActor } from '../../platform/actor';
import { zod } from '../../platform/validation';
import { PeopleService } from './people.service';

@Controller('api/app')
@Allow('user')
export class PeopleController {
  constructor(private readonly people: PeopleService) {}

  @Get('employees')
  directory(
    @CurrentUser() actor: UserActor,
    @Query(zod(employeeListQuerySchema)) query: EmployeeListQuery,
  ): Promise<EmployeePage> {
    return this.people.directory(actor, query);
  }
}
