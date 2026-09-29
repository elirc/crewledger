import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { AppError } from '../../platform/problem';
import { RedisService } from '../../platform/redis.service';

const MAX_ATTEMPTS = 10;
const WINDOW_SECONDS = 15 * 60;

/** Slows down someone who guesses passwords. The window starts at the first attempt. */
@Injectable()
export class AttemptLimiter {
  private readonly logger = new Logger(AttemptLimiter.name);

  constructor(private readonly redis: RedisService) {}

  /** Call it before checking the password, or parallel guesses would all be let through. */
  async take(kind: string, subject: string): Promise<void> {
    if ((await this.count(key(kind, subject))) > MAX_ATTEMPTS) {
      throw new AppError(
        429,
        'too_many_attempts',
        'Too many attempts. Wait 15 minutes, then try again.',
      );
    }
  }

  /** Call it once the password was right, so that a few typos a day never add up. */
  async clear(kind: string, subject: string): Promise<void> {
    await this.redis.client.del(key(kind, subject)).catch((error: unknown) => this.report(error));
  }

  private async count(name: string): Promise<number> {
    try {
      const replies = await this.redis.client
        .multi()
        .set(name, 0, 'EX', WINDOW_SECONDS, 'NX')
        .incr(name)
        .exec();
      const [error, used] = replies?.[1] ?? [new Error('Redis did not answer'), null];
      if (error) throw error;
      return Number(used);
    } catch (error) {
      // Without Redis we lose the limit, not the ability to sign in.
      this.report(error);
      return 0;
    }
  }

  private report(error: unknown) {
    this.logger.error(error, 'sign-in attempts are not being limited');
  }
}

/** Hashed, because email addresses do not belong in Redis. */
const key = (kind: string, subject: string) =>
  `attempts:${kind}:${createHash('sha256').update(subject).digest('hex')}`;
