import { Module } from '@nestjs/common';
import { AttemptLimiter } from './attempt-limiter';
import { AuthController } from './auth.controller';
import { IdentityService } from './identity.service';
import { MeController } from './me.controller';
import { PasswordService } from './password.service';
import { SessionsService } from './sessions.service';
import { SignInService } from './sign-in.service';

@Module({
  controllers: [AuthController, MeController],
  providers: [AttemptLimiter, IdentityService, PasswordService, SessionsService, SignInService],
  exports: [IdentityService],
})
export class IdentityModule {}
