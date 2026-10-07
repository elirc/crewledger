import { Module } from '@nestjs/common';
import { CompaniesModule } from '../companies';
import { AttemptLimiter } from './attempt-limiter';
import { AuthController } from './auth.controller';
import { IdentityService } from './identity.service';
import { MeController } from './me.controller';
import { PasswordService } from './password.service';
import { SessionsService } from './sessions.service';
import { SignInService } from './sign-in.service';
import { SsoController } from './sso.controller';
import { SsoService } from './sso.service';

@Module({
  imports: [CompaniesModule],
  controllers: [AuthController, MeController, SsoController],
  providers: [
    AttemptLimiter,
    IdentityService,
    PasswordService,
    SessionsService,
    SignInService,
    SsoService,
  ],
  exports: [IdentityService],
})
export class IdentityModule {}
