import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import { ENV, type Env } from './env';
import { AppError } from './problem';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Set-up shared by the real server and the integration tests. */
export function configureHttp(app: NestExpressApplication): NestExpressApplication {
  const env = app.get<Env>(ENV);
  app.set('trust proxy', 'loopback, linklocal, uniquelocal');
  app.disable('x-powered-by');
  app.use(cookieParser());
  // Cookies are SameSite=Lax. This also stops a sibling subdomain from posting to us.
  app.use('/api/app', (req: Request, _res: Response, next: NextFunction) => {
    const { origin } = req.headers;
    next(
      SAFE.has(req.method) || !origin || origin === env.WEB_ORIGIN
        ? undefined
        : new AppError(403, 'bad_origin', 'This request came from an unexpected site'),
    );
  });
  app.enableShutdownHooks();
  return app;
}
