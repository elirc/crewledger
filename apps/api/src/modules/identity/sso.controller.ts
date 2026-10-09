import {
  Body,
  Controller,
  Get,
  Header,
  Inject,
  Post,
  Query,
  Req,
  Res,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import {
  ssoAnswerSchema,
  ssoPromptSchema,
  ssoStartSchema,
  type SsoAnswer,
  type SsoPrompt,
  type SsoStart,
} from '@crewledger/contracts';
import type { CookieOptions, Request, Response } from 'express';
import { Allow } from '../../platform/actor';
import { ENV, type Env } from '../../platform/env';
import { zod } from '../../platform/validation';
import { cookieOptions, readCookie, setSessionCookie } from './cookies';
import { mockProviderPage } from './sso-mock-page';
import { SsoRefusalFilter } from './sso-refusal.filter';
import { MockSsoGuard, SSO_PATH, SsoService, STATE_SECONDS } from './sso.service';

const STATE_COOKIE = 'cl_sso_state';

/** The browser navigates to these routes. They are not for fetch. */
@Controller(SSO_PATH)
@Allow('public')
@UseGuards(MockSsoGuard)
@UseFilters(SsoRefusalFilter)
export class SsoController {
  private readonly stateCookie: CookieOptions;

  constructor(
    private readonly sso: SsoService,
    @Inject(ENV) private readonly env: Env,
  ) {
    this.stateCookie = { ...cookieOptions(env), path: SSO_PATH };
  }

  @Get('start')
  async start(@Query(zod(ssoStartSchema)) query: SsoStart, @Res() res: Response): Promise<void> {
    const { state, url } = await this.sso.start(query.email);
    res.cookie(STATE_COOKIE, state, { ...this.stateCookie, maxAge: STATE_SECONDS * 1000 });
    res.redirect(302, url);
  }

  @Get('mock')
  @Header('content-type', 'text/html; charset=utf-8')
  @Header(
    'content-security-policy',
    "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  )
  async mock(@Query(zod(ssoPromptSchema)) query: SsoPrompt): Promise<string> {
    const issuer = await this.sso.issuer(query.state);
    return mockProviderPage({ issuer, state: query.state, email: query.login_hint });
  }

  @Post('callback')
  async callback(
    @Body(zod(ssoAnswerSchema)) answer: SsoAnswer,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const token = await this.sso.finish(answer, readCookie(req, STATE_COOKIE));
    res.clearCookie(STATE_COOKIE, this.stateCookie);
    setSessionCookie(res, this.env, token);
    res.redirect(303, `${this.env.WEB_ORIGIN}/`);
  }
}
