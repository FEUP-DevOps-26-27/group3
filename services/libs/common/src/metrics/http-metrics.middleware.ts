import { Injectable, NestMiddleware } from '@nestjs/common';
import type { Counter, Histogram } from '@prometheus-io/client';
import { InjectMetric } from '@willsoto/nestjs-prometheus';
import type { NextFunction, Request, Response } from 'express';

export const HTTP_DURATION_METRIC = 'http_request_duration_seconds';
export const HTTP_REQUESTS_METRIC = 'http_requests_total';
export const HTTP_ERRORS_METRIC = 'http_request_errors_total';

type Labels = 'method' | 'route' | 'status_code';

/**
 * Records every request once its response is sent, so the status is the real
 * one even when a guard, a pipe or the exception filter produced it: its
 * duration, a request count, and an error count for statuses of 400 and up.
 */
@Injectable()
export class HttpMetricsMiddleware implements NestMiddleware {
  constructor(
    @InjectMetric(HTTP_DURATION_METRIC)
    private readonly duration: Histogram<Labels>,
    @InjectMetric(HTTP_REQUESTS_METRIC)
    private readonly requests: Counter<Labels>,
    @InjectMetric(HTTP_ERRORS_METRIC)
    private readonly errors: Counter<Labels>,
  ) {}

  use(req: Request, res: Response, next: NextFunction): void {
    const end = this.duration.startTimer();
    res.on('finish', () => {
      // The route pattern (/tickets/:id), never the raw URL, which would
      // create one series per id. Wildcards are Nest's own catch-all routes.
      const path = (req.route as { path?: string } | undefined)?.path;
      const labels = {
        method: req.method,
        route: path && !path.includes('*') ? path : 'unmatched',
        status_code: String(res.statusCode),
      };
      end(labels);
      this.requests.inc(labels);
      if (res.statusCode >= 400) this.errors.inc(labels);
    });
    next();
  }
}
