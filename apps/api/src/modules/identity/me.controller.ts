import { Controller, Get } from '@nestjs/common';
import type { Me } from '@crewledger/contracts';
import { Allow, CurrentActor, type SystemActor, type UserActor } from '../../platform/actor';
import { IdentityService } from './identity.service';

@Controller('api/app/me')
@Allow('user', 'system')
export class MeController {
  constructor(private readonly identity: IdentityService) {}

  @Get()
  me(@CurrentActor() actor: UserActor | SystemActor): Promise<Me> {
    return this.identity.me(actor);
  }
}
