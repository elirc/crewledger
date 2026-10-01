import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { changePasswordSchema, type ChangePassword, type Me } from '@crewledger/contracts';
import { Allow, CurrentActor, type SystemActor, type UserActor } from '../../platform/actor';
import { zod } from '../../platform/validation';
import { IdentityService } from './identity.service';
import { PasswordService } from './password.service';

@Controller('api/app/me')
@Allow('user', 'system')
export class MeController {
  constructor(
    private readonly identity: IdentityService,
    private readonly passwords: PasswordService,
  ) {}

  @Get()
  me(@CurrentActor() actor: UserActor | SystemActor): Promise<Me> {
    return this.identity.me(actor);
  }

  @Post('password')
  @HttpCode(204)
  changePassword(
    @CurrentActor() actor: UserActor | SystemActor,
    @Body(zod(changePasswordSchema)) body: ChangePassword,
  ): Promise<void> {
    return this.passwords.change(actor, body);
  }
}
