import { createHash } from 'node:crypto';
import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { Day } from '@crewledger/dates';
import type { Role } from '@crewledger/permissions';
import type { NextFunction, Response } from 'express';
import type { Actor, RequestWithActor } from './actor';
import { Clock } from './clock';
import { PrismaService } from './prisma.service';

export const SESSION_COOKIE = 'cl_session';

/** We store the hash, so a copy of the database does not contain usable sessions. */
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

interface SessionRow {
  session_id: string;
  user_id: string;
  company_id: string | null;
  employee_id: string | null;
  end_date: Day | null;
  today: Day | null;
  roles: Role[];
  is_manager: boolean;
}

/** Works out who is calling. It never refuses anyone, that is the guard's job. */
@Injectable()
export class SessionMiddleware implements NestMiddleware {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
  ) {}

  async use(req: RequestWithActor, _res: Response, next: NextFunction) {
    const token = (req.cookies as Record<string, unknown> | undefined)?.[SESSION_COOKIE];
    // cookie-parser turns a value like `j:{}` into an object.
    if (typeof token === 'string' && !req.actor)
      req.actor = (await this.resolve(token)) ?? { type: 'guest' };
    next();
  }

  /** One query, because it runs on every request. */
  async resolve(token: string): Promise<Actor | null> {
    const now = this.clock.now();
    const [row] = await this.prisma.client.$queryRaw<SessionRow[]>`
      SELECT s.id AS session_id, u.id AS user_id, u.company_id, e.id AS employee_id,
        e.end_date::text, day.today::text,
        ARRAY(SELECT role::text FROM user_roles r WHERE r.user_id = u.id) AS roles,
        EXISTS (
          SELECT 1 FROM manager_assignments m
          WHERE m.company_id = u.company_id AND m.manager_id = e.id AND m.superseded_at IS NULL
            AND m.effective_from <= day.today
            AND (m.effective_to IS NULL OR m.effective_to > day.today)
        ) AS is_manager
      FROM sessions s
      JOIN users u ON u.id = s.user_id AND u.disabled_at IS NULL
      LEFT JOIN companies c ON c.id = u.company_id
      LEFT JOIN LATERAL (
        SELECT (${now}::timestamptz AT TIME ZONE c.time_zone)::date AS today
      ) AS day ON true
      LEFT JOIN employees e ON e.company_id = u.company_id AND e.id = u.employee_id
      WHERE s.token_hash = ${hashToken(token)} AND s.revoked_at IS NULL AND s.expires_at > ${now}
        AND (c.id IS NULL OR c.status = 'active')`;
    if (!row) return null;

    const base = { userId: row.user_id, sessionId: row.session_id };
    if (row.company_id === null) {
      if (!row.roles.includes('system_admin')) return null;
      return { type: 'system', ...base, roles: ['system_admin'] };
    }
    const today = row.today!;
    // Someone who has left loses what was assigned to them, and may only read what is their own.
    const hasLeft = row.end_date !== null && row.end_date <= today;
    const roles: Role[] = hasLeft
      ? ['former_employee']
      : row.roles.filter((role) => role !== 'system_admin');
    if (row.employee_id && !hasLeft) roles.push('employee');
    if (row.is_manager && !hasLeft) roles.push('manager');
    return {
      type: 'user',
      ...base,
      companyId: row.company_id,
      employeeId: row.employee_id ?? undefined,
      roles,
      today,
    };
  }
}
