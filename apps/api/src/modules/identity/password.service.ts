import { Injectable } from '@nestjs/common';
import type { ChangePassword } from '@crewledger/contracts';
import { hashPassword, verifyPassword } from '@crewledger/db';
import type { SystemActor, UserActor } from '../../platform/actor';
import { AppError } from '../../platform/problem';
import { PrismaService } from '../../platform/prisma.service';
import { AttemptLimiter } from './attempt-limiter';
import { SessionsService } from './sessions.service';

@Injectable()
export class PasswordService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly attempts: AttemptLimiter,
    private readonly sessions: SessionsService,
  ) {}

  /** Someone who changes a password may fear that it leaked, so other sessions end too. */
  async change(actor: UserActor | SystemActor, input: ChangePassword): Promise<void> {
    const { userId, sessionId } = actor;
    // A stolen session must not become a way to guess the password.
    await this.attempts.take('password', userId);

    const { passwordHash } = await this.prisma.client.user.findUniqueOrThrow({
      where: { id: userId },
      select: { passwordHash: true },
    });
    if (!passwordHash) {
      throw AppError.conflict(
        'no_password',
        'You sign in through your company, so there is no password to change here',
      );
    }
    if (!(await verifyPassword(input.currentPassword, passwordHash))) {
      throw AppError.invalid('wrong_password', 'The current password is not right', [
        { path: 'currentPassword', message: 'This is not your current password' },
      ]);
    }

    const next = await hashPassword(input.newPassword);
    await this.prisma.transaction(async (tx) => {
      const { count } = await tx.user.updateMany({
        where: { id: userId, passwordHash },
        data: { passwordHash: next },
      });
      if (count === 0) {
        throw AppError.conflict('password_changed', 'Your password was just changed elsewhere');
      }
      await this.sessions.revokeAll(tx, userId, sessionId);
    });
    await this.attempts.clear('password', userId);
  }
}
