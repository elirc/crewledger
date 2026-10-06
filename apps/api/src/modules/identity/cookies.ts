import type { CookieOptions, Request, Response } from 'express';
import type { Env } from '../../platform/env';
import { SESSION_COOKIE } from '../../platform/session';
import { SESSION_MS } from './sessions.service';

export const cookieOptions = (env: Env): CookieOptions => ({
  httpOnly: true,
  sameSite: 'lax',
  secure: env.NODE_ENV === 'production',
  path: '/',
});

export function readCookie(req: Request, name: string): string | undefined {
  const value = (req.cookies as Record<string, unknown> | undefined)?.[name];
  return typeof value === 'string' ? value : undefined;
}

export function setSessionCookie(res: Response, env: Env, token: string) {
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions(env), maxAge: SESSION_MS });
}

export function clearSessionCookie(res: Response, env: Env) {
  res.clearCookie(SESSION_COOKIE, cookieOptions(env));
}
