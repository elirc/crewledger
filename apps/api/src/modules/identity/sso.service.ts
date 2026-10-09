import { randomBytes } from 'node:crypto';
import { Inject, Injectable, type CanActivate } from '@nestjs/common';
import { ENV, type Env } from '../../platform/env';
import { AppError } from '../../platform/problem';
import { PrismaService } from '../../platform/prisma.service';
import { RedisService } from '../../platform/redis.service';
import { hashToken } from '../../platform/session';
import { SessionsService } from './sessions.service';

export const SSO_PATH = '/api/app/auth/sso';
export const STATE_SECONDS = 10 * 60;

/**
 * The mock identity provider believes whatever address it is given, so it lets anyone in as
 * anyone. Every step of the flow is closed unless someone switched it on, and in production
 * even then. NODE_ENV alone is not enough, because it means development when it is missing.
 */
@Injectable()
export class MockSsoGuard implements CanActivate {
  constructor(@Inject(ENV) private readonly env: Env) {}

  canActivate(): boolean {
    if (this.env.SSO_MOCK === 'on' && this.env.NODE_ENV !== 'production') return true;
    throw AppError.notFound('Single sign-on');
  }
}

/**
 * Single sign-on through the identity provider of a company. We remember on our side which
 * connection a sign-in was started for, so the browser never gets to say which company it is.
 */
@Injectable()
export class SsoService {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly sessions: SessionsService,
  ) {}

  /** Returns where to send the browser, and the state it has to bring back. */
  async start(email: string): Promise<{ state: string; url: string }> {
    const connection = await this.prisma.client.ssoConnection.findFirst({
      where: { emailDomain: domainOf(email), enabled: true },
      select: { id: true },
    });
    if (!connection) {
      throw new AppError(
        404,
        'sso_not_set_up',
        'Single sign-on is not set up for this address. Sign in with your password',
      );
    }
    const state = randomBytes(32).toString('base64url');
    await this.redis.client.set(key(state), connection.id, 'EX', STATE_SECONDS);
    const query = new URLSearchParams({ state, login_hint: email });
    return { state, url: `${this.env.WEB_ORIGIN}${SSO_PATH}/mock?${query}` };
  }

  /** The identity provider that a sign-in was started for. Does not use up the state. */
  async issuer(state: string): Promise<string> {
    return (await this.connection(await this.redis.client.get(key(state)))).issuer;
  }

  /**
   * Returns the token of a new session. `browserState` comes from a cookie. Without it,
   * someone could start a sign-in and have another person's browser finish it, who would
   * then work in the wrong account.
   */
  async finish(
    answer: { state: string; email: string },
    browserState: string | undefined,
  ): Promise<string> {
    if (answer.state !== browserState) throw expired();
    const connection = await this.connection(await this.redis.client.getdel(key(answer.state)));

    // The identity provider can only speak for its own domain, and only in its own company.
    const user =
      domainOf(answer.email) === connection.emailDomain
        ? await this.prisma.client.user.findFirst({
            where: { companyId: connection.companyId, email: answer.email, disabledAt: null },
            select: { id: true },
          })
        : null;
    const token = user && (await this.sessions.open(user.id));
    if (!token) {
      throw new AppError(
        403,
        'sso_no_account',
        'There is no active account for this address. Ask your HR team',
      );
    }
    return token;
  }

  private async connection(id: string | null) {
    const connection =
      id &&
      (await this.prisma.client.ssoConnection.findFirst({
        where: { id, enabled: true },
        select: { companyId: true, issuer: true, emailDomain: true },
      }));
    if (!connection) throw expired();
    return connection;
  }
}

const key = (state: string) => `sso:${hashToken(state)}`;

const domainOf = (email: string) => email.slice(email.lastIndexOf('@') + 1);

const expired = () =>
  new AppError(401, 'sso_expired', 'This sign-in took too long or was already used. Start again');
