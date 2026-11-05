import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import {
  idSchema,
  payDetailsChangeSchema,
  pensionChoiceSchema,
  type PayDetailsChange,
  type PayDetailsOverview,
  type PensionChoice,
} from '@crewledger/contracts';
import { Allow, CurrentUser, type UserActor } from '../../platform/actor';
import { zod } from '../../platform/validation';
import { PayDetailsService } from './pay-details.service';

@Controller('api/app')
@Allow('user')
export class PayDetailsController {
  constructor(private readonly details: PayDetailsService) {}

  @Get('employees/:id/pay-details')
  read(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
  ): Promise<PayDetailsOverview> {
    return this.details.read(actor, id);
  }

  @Post('employees/:id/pay-details-changes')
  @HttpCode(200)
  change(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
    @Body(zod(payDetailsChangeSchema)) body: PayDetailsChange,
  ): Promise<PayDetailsOverview> {
    return this.details.change(actor, id, body);
  }

  @Post('me/pension-changes')
  @HttpCode(200)
  choosePension(
    @CurrentUser() actor: UserActor,
    @Body(zod(pensionChoiceSchema)) body: PensionChoice,
  ): Promise<PayDetailsOverview> {
    return this.details.choosePension(actor, body);
  }
}
