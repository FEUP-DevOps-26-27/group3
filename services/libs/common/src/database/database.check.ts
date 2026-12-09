import { Inject, Injectable } from '@nestjs/common';
import type { ReadinessCheck } from '../health/readiness-check';

/** The part of a Prisma client the readiness check needs. */
export interface DatabaseClient {
  $queryRawUnsafe(query: string): Promise<unknown>;
}

/** Token under which each service provides its Prisma client. */
export const DATABASE_CLIENT = Symbol('DATABASE_CLIENT');

/** How long the database has to answer before the service counts as not ready. */
export const DATABASE_CHECK_TIMEOUT_MS = 2000;

/** Readiness check: the service is ready only while its database answers. */
@Injectable()
export class DatabaseCheck implements ReadinessCheck {
  readonly name = 'database';

  constructor(@Inject(DATABASE_CLIENT) private readonly db: DatabaseClient) {}

  async isReady(): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), DATABASE_CHECK_TIMEOUT_MS);
    });
    const query = this.db.$queryRawUnsafe('SELECT 1').then(
      () => true,
      () => false,
    );
    try {
      return await Promise.race([query, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
}
