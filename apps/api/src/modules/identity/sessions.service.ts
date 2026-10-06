import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { Db } from '@crewledger/db';
import { Clock } from '../../platform/clock';
import { PrismaService } from '../../platform/prisma.service';
import { hashToken, SessionMiddleware } from '../../platform/session';

export const SESSION_MS = 12 * 60 * 60 * 1000;

@Injectable()
export class SessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly sessions: SessionMiddleware,
  ) {}

  /**
   * Starts a session and returns its token, or null when the account may not have one.
   * `passwordHash` is the one that was just checked, if the person used a password.
   */
  async open(userId: string, passwordHash?: string): Promise<string | null> {
    const token = randomBytes(32).toString('base64url');
    const opened = await this.prisma.transaction(async (tx) => {
      if (passwordHash !== undefined) {
        // The lock makes us wait for a password change that is under way. Without it, a thief
        // could sign in with the old password just after every other session was revoked.
        const unchanged = await tx.$queryRaw<unknown[]>`
          SELECT 1 FROM users WHERE id = ${userId}::uuid AND password_hash = ${passwordHash}
          FOR SHARE`;
        if (unchanged.length === 0) return false;
      }
      const expiresAt = new Date(this.clock.now().getTime() + SESSION_MS);
      await tx.session.create({ data: { userId, tokenHash: hashToken(token), expiresAt } });
      return true;
    });
    if (!opened) return null;

    // One place decides which accounts can be used, for example not those of a suspended
    // company. A session that it ignores would only send the person round in circles.
    if (await this.sessions.resolve(token)) return token;
    await this.revoke(token);
    return null;
  }

  async revoke(token: string): Promise<void> {
    await this.prisma.client.session.updateMany({
      where: { tokenHash: hashToken(token), revokedAt: null },
      data: { revokedAt: this.clock.now() },
    });
  }

  /** Signs the account out everywhere, except in the session that asks for it, if any. */
  async revokeAll(tx: Db, userId: string, exceptSessionId?: string): Promise<void> {
    await tx.session.updateMany({
      where: { userId, revokedAt: null, id: { not: exceptSessionId } },
      data: { revokedAt: this.clock.now() },
    });
  }
}
