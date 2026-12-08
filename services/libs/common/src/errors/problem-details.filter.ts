import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { STATUS_CODES } from 'http';
import type { Request, Response } from 'express';
import { ProblemException } from './problem.exception';
import { HttpAdapterHost } from '@nestjs/core';

export const PROBLEM_CONTENT_TYPE = 'application/problem+json';

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  [extension: string]: unknown;
}

/** Turns every error into an RFC 9457 problem details response.
 * Unexpected errors become a 500 without internal details, and are logged.
 */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemDetailsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();

    const problem = this.toProblem(exception);
    problem.instance = req.originalUrl ?? req.url;

    if (problem.status >= 500) {
      this.logger.error(
        { err: exception, instance: problem.instance },
        'Unhandled error',
      );
    }

    res.status(problem.status).type(PROBLEM_CONTENT_TYPE).json(problem);
  }

  toProblem(exception: unknown): ProblemDetails {
    if (exception instanceof ProblemException) {
      const { type, title, status, detail, extensions } = exception.problem;
      return { ...extensions, type, title, status, detail };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const title = STATUS_CODES[status] ?? 'Error';
      const detail = this.detailOf(exception);
      return {
        type: 'about:blank',
        title,
        status,
        detail: detail == title ? undefined : detail,
      };
    }

    const status = HttpStatus.INTERNAL_SERVER_ERROR;
    return { type: 'about:blank', title: STATUS_CODES[status]!, status };
  }

  /** Nest puts validation messsages in `message`, as a string or a list */
  private detailOf(exception: HttpException): string | undefined {
    const body = exception.getResponse();
    if (typeof body === 'string') {
      return body;
    }
    const message = (body as { message?: unknown }).message;
    if (Array.isArray(message)) {
      return message.join('; ');
    }
    return typeof message == 'string' ? message : undefined;
  }
}
