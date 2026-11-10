import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import {
  idSchema,
  saveBenefitPlanSchema,
  saveEnrolmentWindowSchema,
  type BenefitPlanDetails,
  type EnrolmentWindowDetails,
  type SaveBenefitPlan,
  type SaveEnrolmentWindow,
} from '@crewledger/contracts';
import { Allow, CurrentUser, type UserActor } from '../../platform/actor';
import { zod } from '../../platform/validation';
import { PlansService } from './plans.service';
import { WindowsService } from './windows.service';

@Controller('api/app')
@Allow('user')
export class BenefitsController {
  constructor(
    private readonly plans: PlansService,
    private readonly windows: WindowsService,
  ) {}

  @Get('benefit-plans')
  async listPlans(@CurrentUser() actor: UserActor): Promise<{ items: BenefitPlanDetails[] }> {
    return { items: await this.plans.list(actor) };
  }

  @Post('benefit-plans')
  createPlan(
    @CurrentUser() actor: UserActor,
    @Body(zod(saveBenefitPlanSchema)) body: SaveBenefitPlan,
  ): Promise<BenefitPlanDetails> {
    return this.plans.create(actor, body);
  }

  @Put('benefit-plans/:id')
  updatePlan(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
    @Body(zod(saveBenefitPlanSchema)) body: SaveBenefitPlan,
  ): Promise<BenefitPlanDetails> {
    return this.plans.update(actor, id, body);
  }

  @Get('enrolment-windows')
  async listWindows(@CurrentUser() actor: UserActor): Promise<{ items: EnrolmentWindowDetails[] }> {
    return { items: await this.windows.list(actor) };
  }

  @Post('enrolment-windows')
  createWindow(
    @CurrentUser() actor: UserActor,
    @Body(zod(saveEnrolmentWindowSchema)) body: SaveEnrolmentWindow,
  ): Promise<EnrolmentWindowDetails> {
    return this.windows.create(actor, body);
  }

  @Put('enrolment-windows/:id')
  updateWindow(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
    @Body(zod(saveEnrolmentWindowSchema)) body: SaveEnrolmentWindow,
  ): Promise<EnrolmentWindowDetails> {
    return this.windows.update(actor, id, body);
  }

  @Delete('enrolment-windows/:id')
  @HttpCode(204)
  removeWindow(
    @CurrentUser() actor: UserActor,
    @Param('id', zod(idSchema)) id: string,
  ): Promise<void> {
    return this.windows.remove(actor, id);
  }
}
