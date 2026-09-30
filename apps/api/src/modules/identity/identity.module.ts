import { Module } from '@nestjs/common';
import { AttemptLimiter } from './attempt-limiter';
import { AuthController } from './auth.controller';
import { IdentityService } from './identity.service';
import { MeController } from './me.controller';
import { SessionsService } from './sessions.service';
import { SignInService } from './sign-in.service';

@Module({
  controllers: [AuthController, MeController],
  providers: [AttemptLimiter, IdentityService, SessionsService, SignInService],
})
export class IdentityModule {}
