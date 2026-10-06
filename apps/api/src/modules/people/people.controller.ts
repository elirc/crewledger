import { Body, Controller, Get, Param, Patch, Query } from '@nestjs/common';
import {
  contactDetailsSchema,
  employeeListQuerySchema,
  idSchema,
  type ContactDetails,
  type EmployeeListQuery,
  type EmployeePage,
  type EmployeeProfile,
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

  @Get('employees/:id')
  profile(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
  ): Promise<EmployeeProfile> {
    return this.people.profile(actor, id);
  }

  @Patch('employees/:id')
  updateContact(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
    @Body(zod(contactDetailsSchema)) body: ContactDetails,
  ): Promise<EmployeeProfile> {
    return this.people.updateContact(actor, id, body);
  }

  @Patch('me/contact')
  updateOwnContact(
    @CurrentUser() actor: UserActor,
    @Body(zod(contactDetailsSchema)) body: ContactDetails,
  ): Promise<EmployeeProfile> {
    return this.people.updateOwnContact(actor, body);
  }
}
