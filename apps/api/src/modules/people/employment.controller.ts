import { Body, Controller, Delete, HttpCode, Param, Post } from '@nestjs/common';
import {
  hireSchema,
  idSchema,
  terminationSchema,
  type EmployeeProfile,
  type Hire,
  type Termination,
} from '@crewledger/contracts';
import { Allow, CurrentUser, type UserActor } from '../../platform/actor';
import { zod } from '../../platform/validation';
import { EmploymentService } from './employment.service';

@Controller('api/app/employees')
@Allow('user')
export class EmploymentController {
  constructor(private readonly employment: EmploymentService) {}

  @Post()
  hire(
    @CurrentUser() actor: UserActor,
    @Body(zod(hireSchema)) body: Hire,
  ): Promise<EmployeeProfile> {
    return this.employment.hire(actor, body);
  }

  @Post(':id/termination')
  @HttpCode(200)
  terminate(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
    @Body(zod(terminationSchema)) body: Termination,
  ): Promise<EmployeeProfile> {
    return this.employment.terminate(actor, id, body);
  }

  @Delete(':id/termination')
  undoTermination(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
  ): Promise<EmployeeProfile> {
    return this.employment.undoTermination(actor, id);
  }
}
