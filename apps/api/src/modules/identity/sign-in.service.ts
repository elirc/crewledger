import { randomBytes } from 'node:crypto';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { SignIn } from '@crewledger/contracts';
import { hashPassword, verifyPassword } from '@crewledger/db';
import { AppError } from '../../platform/problem';
import { PrismaService } from '../../platform/prisma.service';
import { AttemptLimiter } from './attempt-limiter';
import { SessionsService } from './sessions.service';

@Injectable()
export class SignInService implements OnModuleInit {
  /** The hash of a password that nobody knows. */
  private decoy = '';

  constructor(
    private readonly prisma: PrismaService,
    private readonly attempts: AttemptLimiter,
    private readonly sessions: SessionsService,
  ) {}

  async onModuleInit() {
    this.decoy = await hashPassword(randomBytes(32).toString('hex'));
  }

  /**
   * Returns the token of a new session. Every refusal looks the same and takes the same
   * work, so nobody can find out which addresses have an account.
   */
  async signIn({ email, password }: SignIn, ip: string): Promise<string> {
    const who = `${email} ${ip}`;
    await this.attempts.take('sign-in', who);

    const user = await this.prisma.client.user.findUnique({
      where: { email },
      select: { id: true, passwordHash: true, disabledAt: true },
    });
    const correct = await verifyPassword(password, user?.passwordHash ?? this.decoy);
    if (!user?.passwordHash || !correct || user.disabledAt) throw refused();

    const token = await this.sessions.open(user.id, user.passwordHash);
    if (!token) throw refused();
    await this.attempts.clear('sign-in', who);
    return token;
  }
}

const refused = () =>
  new AppError(401, 'invalid_credentials', 'The email address or the password is not right');
