import {
  createParamDecorator,
  Injectable,
  SetMetadata,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Day } from '@crewledger/dates';
import type { Role } from '@crewledger/permissions';
import type { Request } from 'express';
import { AppError } from './problem';

/** Someone signed in to one company. */
export interface UserActor {
  type: 'user';
  userId: string;
  sessionId: string;
  companyId: string;
  /** Absent for accounts that are not linked to an employee record. */
  employeeId?: string;
  roles: Role[];
  /** The company's current day. Use this instead of asking the clock. */
  today: Day;
}
/** Looks after the platform. Has no company and no access to the people in one. */
export interface SystemActor {
  type: 'system';
  userId: string;
  sessionId: string;
  roles: ['system_admin'];
}
export interface ApiKeyActor {
  type: 'apiKey';
  keyId: string;
  companyId: string;
  scopes: string[];
}
export type Actor = { type: 'guest' } | UserActor | SystemActor | ApiKeyActor;

export type RequestWithActor = Request & { id: string; actor?: Actor };

type Audience = 'public' | 'user' | 'system' | 'apiKey';
const ALLOW = 'crewledger:allow';

/**
 * Who may call a route. Every route needs one, and a route without it is refused.
 * This checks the kind of caller only. The service still has to ask AccessService
 * whether the caller may touch this particular record (ADR 7).
 */
export const Allow = (...audiences: Audience[]) => SetMetadata(ALLOW, audiences);

/** The signed-in company user. Only for routes with `@Allow('user')`. */
export const CurrentUser = createParamDecorator((_: unknown, context: ExecutionContext) =>
  requireUser(actorOf(context)),
);

/** The signed-in system administrator. Only for routes with `@Allow('system')`. */
export const CurrentSystemAdmin = createParamDecorator((_: unknown, context: ExecutionContext) =>
  requireSystem(actorOf(context)),
);

export const CurrentActor = createParamDecorator((_: unknown, context: ExecutionContext) =>
  actorOf(context),
);

function actorOf(context: ExecutionContext): Actor {
  return context.switchToHttp().getRequest<RequestWithActor>().actor ?? { type: 'guest' };
}

@Injectable()
export class ActorGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const audiences = this.reflector.getAllAndOverride<Audience[] | undefined>(ALLOW, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!audiences) {
      throw new Error(`${context.getClass().name} has a route without @Allow()`);
    }
    const actor = actorOf(context);
    if (audiences.some((audience) => audience === 'public' || audience === actor.type)) return true;
    throw actor.type === 'guest' ? AppError.unauthenticated() : AppError.forbidden();
  }
}

export function requireUser(actor: Actor): UserActor {
  if (actor.type === 'guest') throw AppError.unauthenticated();
  if (actor.type !== 'user') throw AppError.forbidden();
  return actor;
}

export function requireSystem(actor: Actor): SystemActor {
  if (actor.type === 'guest') throw AppError.unauthenticated();
  if (actor.type !== 'system') throw AppError.forbidden();
  return actor;
}
