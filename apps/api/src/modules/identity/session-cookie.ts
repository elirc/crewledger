import type { CookieOptions, Request, Response } from 'express';
import type { Env } from '../../platform/env';
import { SESSION_COOKIE } from '../../platform/session';
import { SESSION_MS } from './sessions.service';

const options = (env: Env): CookieOptions => ({
  httpOnly: true,
  sameSite: 'lax',
  secure: env.NODE_ENV === 'production',
  path: '/',
});

export function setSessionCookie(res: Response, env: Env, token: string) {
  res.cookie(SESSION_COOKIE, token, { ...options(env), maxAge: SESSION_MS });
}

export function clearSessionCookie(res: Response, env: Env) {
  res.clearCookie(SESSION_COOKIE, options(env));
}

export function readSessionCookie(req: Request): string | undefined {
  const token = (req.cookies as Record<string, unknown> | undefined)?.[SESSION_COOKIE];
  return typeof token === 'string' ? token : undefined;
}
