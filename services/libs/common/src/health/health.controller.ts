import {
  Controller,
  Get,
  HttpStatus,
  Inject,
  Res,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  HealthCheckResult,
  HealthCheckService,
  HealthIndicatorService,
} from '@nestjs/terminus';
import { ApiOperation, ApiResponse } from '@nestjs/swagger';
import type { Response } from 'express';
import type { SchemaObject } from '../validation/zod';
import { READINESS_CHECKS, type ReadinessCheck } from './readiness-check';

type Status = 'UP' | 'DOWN';

export interface HealthReport {
  status: Status;
  checks?: Record<string, Status>;
}

const healthSchema = (
  status: Status,
  checks?: Record<string, Status>,
): SchemaObject => ({
  type: 'object',
  required: checks ? ['status', 'checks'] : ['status'],
  properties: {
    status: { type: 'string', enum: [status] },
    ...(checks && {
      checks: {
        type: 'object',
        additionalProperties: { type: 'string', enum: ['UP', 'DOWN'] },
        example: checks,
      },
    }),
  },
});

/**
 * Health check pattern; Liveness says the process is running, so an
 * orchestrator restarts it only when it hangs. Readiness also checks
 * the service's dependencies, so traffic is held back while one is down.
 */
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly indicator: HealthIndicatorService,
    @Inject(READINESS_CHECKS) private readonly checks: ReadinessCheck[],
  ) {}

  @Get('live')
  @ApiOperation({ summary: 'Whether the process is running' })
  @ApiResponse({
    status: 200,
    description: 'The process is running',
    schema: healthSchema('UP'),
  })
  live(): HealthReport {
    return { status: 'UP' };
  }

  @Get('ready')
  @ApiOperation({ summary: 'Whether the service can take requests' })
  @ApiResponse({
    status: 200,
    description: 'Ready',
    schema: healthSchema('UP', { database: 'UP', broker: 'UP' }),
  })
  @ApiResponse({
    status: 503,
    description: 'Not ready: a dependency the service needs is down',
    schema: healthSchema('DOWN', { database: 'DOWN', broker: 'UP' }),
  })
  async ready(
    @Res({ passthrough: true }) res: Response,
  ): Promise<HealthReport> {
    const critical = this.checks.filter((check) => check.critical !== false);
    const optional = this.checks.filter((check) => check.critical === false);
    let result: HealthCheckResult;
    try {
      result = await this.health.check(
        critical.map((check) => async () => {
          const indicator = this.indicator.check(check.name);
          return (await check.isReady()) ? indicator.up() : indicator.down();
        }),
      );
    } catch (error) {
      if (!(error instanceof ServiceUnavailableException)) {
        throw error;
      }
      result = error.getResponse() as HealthCheckResult;
      res.status(HttpStatus.SERVICE_UNAVAILABLE);
    }
    const report = toReport(result);
    for (const check of optional) {
      report.checks![check.name] = (await check.isReady()) ? 'UP' : 'DOWN';
    }
    return report;
  }
}

/** Maps Terminus' result to the Health schema of the OpenAPI contract. */
function toReport(result: HealthCheckResult): HealthReport {
  const checks: Record<string, Status> = {};
  for (const [name, detail] of Object.entries(result.details)) {
    checks[name] = detail.status === 'up' ? 'UP' : 'DOWN';
  }
  return { status: result.status === 'ok' ? 'UP' : 'DOWN', checks };
}
