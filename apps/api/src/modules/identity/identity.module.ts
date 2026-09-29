import { Module } from '@nestjs/common';
import { AttemptLimiter } from './attempt-limiter';
import { AuthController } from './auth.controller';
import { SessionsService } from './sessions.service';
import { SignInService } from './sign-in.service';

@Module({
  controllers: [AuthController],
  providers: [AttemptLimiter, SessionsService, SignInService],
})
export class IdentityModule {}
