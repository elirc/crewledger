import { Controller, Get, Res } from '@nestjs/common';
import type { Health } from '@crewledger/contracts';
import type { Response } from 'express';
import { Allow } from './actor';
import { PrismaService } from './prisma.service';
import { RedisService } from './redis.service';

@Controller('health')
@Allow('public')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  /** The process is alive. Used by the container health check. */
  @Get('live')
  live(): Health {
    return { status: 'ok', checks: {} };
  }

  /** The process can do useful work. Redis being down degrades us, the database stops us. */
  @Get('ready')
  async ready(@Res({ passthrough: true }) res: Response): Promise<Health> {
    const [database, redis] = await Promise.all([
      this.prisma.client.$queryRaw`SELECT 1`.then(
        () => 'up' as const,
        () => 'down' as const,
      ),
      this.redis.client.ping().then(
        () => 'up' as const,
        () => 'down' as const,
      ),
    ]);
    if (database === 'down') res.status(503);
    const ok = database === 'up' && redis === 'up';
    return { status: ok ? 'ok' : 'degraded', checks: { database, redis } };
  }
}
