import {
  Catch,
  HttpException,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Problem } from '@crewledger/contracts';
import type { Request, Response } from 'express';

type FieldError = NonNullable<Problem['errors']>[number];

/** An expected failure. `code` is part of the API contract, so do not rename one lightly. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly errors?: FieldError[],
  ) {
    super(message);
  }

  static notFound(what: string) {
    return new AppError(404, 'not_found', `${what} was not found`);
  }
  /** Name the fields when the caller can fix it by typing something else. */
  static conflict(code: string, message: string, errors?: FieldError[]) {
    return new AppError(409, code, message, errors);
  }
  static invalid(code: string, message: string, errors?: FieldError[]) {
    return new AppError(422, code, message, errors);
  }
  static unauthenticated() {
    return new AppError(401, 'unauthenticated', 'Sign in to continue');
  }
  static forbidden() {
    return new AppError(403, 'forbidden', 'You do not have access to this');
  }
}

const titles: Record<number, string> = {
  400: 'Bad request',
  401: 'Not signed in',
  403: 'Forbidden',
  404: 'Not found',
  409: 'Conflict',
  413: 'Too large',
  422: 'Invalid request',
  429: 'Too many requests',
};

@Catch()
export class ProblemFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemFilter.name);

  catch(error: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const req = http.getRequest<Request & { id?: string }>();
    const res = http.getResponse<Response>();
    const { status, code, detail, errors } = this.describe(error);
    if (status >= 500) this.logger.error(error);

    const problem: Problem = {
      type: 'about:blank',
      title: titles[status] ?? 'Something went wrong',
      status,
      code,
      detail,
      errors,
      requestId: req.id,
    };
    if (res.headersSent) return res.end();
    return res.status(status).type('application/problem+json').send(JSON.stringify(problem));
  }

  private describe(error: unknown) {
    if (error instanceof AppError) {
      return {
        status: error.status,
        code: error.code,
        detail: error.message,
        errors: error.errors,
      };
    }
    if (error instanceof HttpException) {
      const status = error.getStatus();
      const code = status === 404 ? 'not_found' : `http_${status}`;
      return { status, code, detail: status < 500 ? error.message : undefined };
    }
    // Express body parser errors carry a status but are not HttpExceptions.
    const status = (error as { status?: unknown } | null)?.status;
    if (typeof status === 'number' && status >= 400 && status < 500) {
      return { status, code: `http_${status}`, detail: 'The request could not be read' };
    }
    return { status: 500, code: 'internal_error' };
  }
}
