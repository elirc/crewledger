import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import {
  chooseBenefitSchema,
  idSchema,
  type ChooseBenefit,
  type EnrolmentList,
} from '@crewledger/contracts';
import { Allow, CurrentUser, type UserActor } from '../../platform/actor';
import { zod } from '../../platform/validation';
import { EnrolmentsService } from './enrolments.service';

@Controller('api/app')
@Allow('user')
export class EnrolmentsController {
  constructor(private readonly enrolments: EnrolmentsService) {}

  @Get('employees/:id/enrolments')
  listEnrolments(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
  ): Promise<EnrolmentList> {
    return this.enrolments.list(actor, id);
  }

  /** The plan is in the body, because addresses end up in the logs of servers in between. */
  @Post('enrolments')
  @HttpCode(200)
  choose(
    @CurrentUser() actor: UserActor,
    @Body(zod(chooseBenefitSchema)) body: ChooseBenefit,
  ): Promise<EnrolmentList> {
    return this.enrolments.choose(actor, body);
  }
}
