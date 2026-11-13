import { randomUUID } from 'node:crypto';
import { Global, Module, type MiddlewareConsumer, type NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, DiscoveryModule } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';
import { AccessService } from './access.service';
import { ActorGuard } from './actor';
import { Clock } from './clock';
import { DirectoryService } from './directory.service';
import { ENV, envProvider } from './env';
import { EventRegistry, Outbox } from './events';
import { Mailer } from './mailer';
import { PrismaService } from './prisma.service';
import { ProblemFilter } from './problem';
import { RedisService } from './redis.service';
import { SessionMiddleware } from './session';

const REQUEST_ID = /^[\w-]{8,64}$/;

@Global()
@Module({
  imports: [
    DiscoveryModule,
    LoggerModule.forRootAsync({
      inject: [ENV],
      useFactory: (env: import('./env').Env) => ({
        pinoHttp: {
          level: env.LOG_LEVEL,
          genReqId: (req, res) => {
            const given = req.headers['x-request-id'];
            const id = typeof given === 'string' && REQUEST_ID.test(given) ? given : randomUUID();
            res.setHeader('x-request-id', id);
            return id;
          },
          // Method, path and ID are enough. Headers and bodies carry personal data.
          serializers: {
            req: (req: { id: string; method: string; url: string }) => ({
              id: req.id,
              method: req.method,
              path: req.url.split('?')[0],
            }),
            res: (res: { statusCode: number }) => ({ status: res.statusCode }),
          },
          autoLogging: { ignore: (req) => req.url?.startsWith('/health') ?? false },
        },
      }),
    }),
  ],
  providers: [
    envProvider,
    Clock,
    AccessService,
    DirectoryService,
    SessionMiddleware,
    Mailer,
    PrismaService,
    RedisService,
    Outbox,
    EventRegistry,
    { provide: APP_FILTER, useClass: ProblemFilter },
    { provide: APP_GUARD, useClass: ActorGuard },
  ],
  exports: [
    ENV,
    Clock,
    AccessService,
    DirectoryService,
    SessionMiddleware,
    Mailer,
    PrismaService,
    RedisService,
    Outbox,
    EventRegistry,
  ],
})
export class PlatformModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(SessionMiddleware).forRoutes('/api/app/*path');
  }
}
