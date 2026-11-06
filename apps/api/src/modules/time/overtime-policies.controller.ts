import { Body, Controller, Get, Put } from '@nestjs/common';
import type { OvertimePolicies } from '@crewledger/contracts';
import { Allow, CurrentUser, type UserActor } from '../../platform/actor';
import { OvertimePoliciesService } from './overtime-policies.service';
import { parseOvertimePolicy } from './validators';

@Controller('api/app/overtime-policy')
@Allow('user')
export class OvertimePoliciesController {
  constructor(private readonly policies: OvertimePoliciesService) {}

  @Get()
  read(@CurrentUser() actor: UserActor): Promise<OvertimePolicies> {
    return this.policies.read(actor);
  }

  @Put()
  save(@CurrentUser() actor: UserActor, @Body() body: unknown): Promise<OvertimePolicies> {
    return this.policies.save(actor, parseOvertimePolicy(body));
  }
}
