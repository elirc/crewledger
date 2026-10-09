import { Catch, Inject, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ENV, type Env } from '../../platform/env';
import { AppError, ProblemFilter } from '../../platform/problem';

/**
 * A browser that navigates to these routes would show our JSON to a person. It goes back to
 * the sign-in page instead, which knows what each code means. Anything else gets the usual
 * answer, also the sign-in page when it asks with fetch.
 */
@Catch()
export class SsoRefusalFilter implements ExceptionFilter {
  private readonly problems = new ProblemFilter();

  constructor(@Inject(ENV) private readonly env: Env) {}

  catch(error: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const isPage = http.getRequest<Request>().accepts(['json', 'html']) === 'html';
    if (!isPage || !(error instanceof AppError)) {
      this.problems.catch(error, host);
      return;
    }
    const query = new URLSearchParams({ sso: error.code });
    http.getResponse<Response>().redirect(303, `${this.env.WEB_ORIGIN}/sign-in?${query}`);
  }
}
