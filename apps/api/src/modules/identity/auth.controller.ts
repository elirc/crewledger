import { Body, Controller, HttpCode, Inject, Ip, Post, Req, Res } from '@nestjs/common';
import { signInSchema, type SignIn } from '@crewledger/contracts';
import type { Request, Response } from 'express';
import { Allow } from '../../platform/actor';
import { ENV, type Env } from '../../platform/env';
import { SESSION_COOKIE } from '../../platform/session';
import { zod } from '../../platform/validation';
import { clearSessionCookie, readCookie, setSessionCookie } from './cookies';
import { SessionsService } from './sessions.service';
import { SignInService } from './sign-in.service';

@Controller('api/app/auth')
@Allow('public')
export class AuthController {
  constructor(
    private readonly signIns: SignInService,
    private readonly sessions: SessionsService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Post('sign-in')
  @HttpCode(204)
  async signIn(
    @Body(zod(signInSchema)) body: SignIn,
    @Ip() ip: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    setSessionCookie(res, this.env, await this.signIns.signIn(body, ip));
  }

  /** Open to guests, so that a session we already ignore is revoked and forgotten too. */
  @Post('sign-out')
  @HttpCode(204)
  async signOut(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    const token = readCookie(req, SESSION_COOKIE);
    if (token) await this.sessions.revoke(token);
    clearSessionCookie(res, this.env);
  }
}
