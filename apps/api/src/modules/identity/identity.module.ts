import { Module } from '@nestjs/common';
import { AuditModule } from '../audit';
import { CompaniesModule } from '../companies';
import { OrgModule } from '../org';
import { AttemptLimiter } from './attempt-limiter';
import { AuthController } from './auth.controller';
import { IdentityService } from './identity.service';
import { LeaversService } from './leavers.service';
import { MeController } from './me.controller';
import { PasswordService } from './password.service';
import { SessionsService } from './sessions.service';
import { SignInService } from './sign-in.service';
import { SsoController } from './sso.controller';
import { SsoService } from './sso.service';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  imports: [AuditModule, CompaniesModule, OrgModule],
  controllers: [AuthController, MeController, SsoController, UsersController],
  providers: [
    AttemptLimiter,
    IdentityService,
    LeaversService,
    PasswordService,
    SessionsService,
    SignInService,
    SsoService,
    UsersService,
  ],
  exports: [IdentityService],
})
export class IdentityModule {}
