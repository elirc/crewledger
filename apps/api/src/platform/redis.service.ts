import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { Redis } from 'ioredis';
import { ENV, type Env } from './env';

/** For counters and short-lived data only. Anything we cannot lose belongs in PostgreSQL. */
@Injectable()
export class RedisService implements OnApplicationShutdown {
  readonly client: Redis;

  constructor(@Inject(ENV) env: Env) {
    this.client = new Redis(env.REDIS_URL, {
      keyPrefix: `${env.QUEUE_PREFIX}:`,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: true,
      commandTimeout: 1_000,
    });
    const logger = new Logger(RedisService.name);
    this.client.on('error', (error) => logger.warn(error.message));
  }

  onApplicationShutdown() {
    this.client.disconnect();
  }
}
