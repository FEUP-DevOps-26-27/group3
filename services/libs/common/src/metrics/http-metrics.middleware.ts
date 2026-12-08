import { Injectable, NestMiddleware } from '@nestjs/common';
import type { Histogram } from '@prometheus-io/client';
import { InjectMetric } from '@willsoto/nestjs-prometheus';
import type { NextFunction, Request, Response } from 'express';

export const HTTP_DURATION_METRIC = 'http_request_duration_seconds';

/**
 * Records every request once its response is sent, so the status is the real
 * one even when a guard, a pipe or the exception filter produced it.
 */
@Injectable()
export class HttpMetricsMiddleware implements NestMiddleware {
  constructor(
    @InjectMetric(HTTP_DURATION_METRIC)
    private readonly duration: Histogram<'method' | 'route' | 'status_code'>,
  ) {}

  use(req: Request, res: Response, next: NextFunction): void {
    const end = this.duration.startTimer();
    res.on('finish', () => {
      // The route pattern (/tickets/:id), never the raw URL, which would
      // create one series per id. Wildcards are Nest's own catch-all routes.
      const path = (req.route as { path?: string } | undefined)?.path;
      end({
        method: req.method,
        route: path && !path.includes('*') ? path : 'unmatched',
        status_code: String(res.statusCode),
      });
    });
    next();
  }
}
