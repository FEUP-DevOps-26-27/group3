import {
  BeforeApplicationShutdown,
  Inject,
  Injectable,
  Module,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { DATABASE_CLIENT } from '../database/database.check';
import { PeriodicTask } from '../jobs/periodic-task';
import { MessagingService } from '../messaging/messaging.service';

export interface OutboxRow {
  id: string;
  type: string;
  payload: unknown;
  correlation_id: string | null;
}

export interface OutboxDatabase {
  $transaction<T>(
    fn: (tx: OutboxTransaction) => Promise<T>,
    options?: { timeout?: number },
  ): Promise<T>;
}

export interface OutboxTransaction {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T>;
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>;
}

export const OUTBOX_BATCH_SIZE = 50;
export const OUTBOX_POLL_MS = 500;

@Injectable()
export class OutboxRelay
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  private readonly task = new PeriodicTask('OutboxRelay', OUTBOX_POLL_MS, () =>
    this.flush().then((n) => n === OUTBOX_BATCH_SIZE),
  );

  constructor(
    @Inject(DATABASE_CLIENT) private readonly db: OutboxDatabase,
    private readonly messaging: MessagingService,
  ) {}

  onApplicationBootstrap(): void {
    this.task.start();
  }

  async beforeApplicationShutdown(): Promise<void> {
    await this.task.stop();
  }

  async flush(): Promise<number> {
    if (!this.messaging.isConnected()) {
      return 0;
    }
    // SKIP LOCKED lets several instances share the outbox. A crash between
    // publishing and marking republishes a row, but its id is the message id,
    // so consumers drop the duplicate.
    return this.db.$transaction(
      async (tx) => {
        const rows = await tx.$queryRawUnsafe<OutboxRow[]>(
          `SELECT id, type, payload, correlation_id FROM outbox_message
           WHERE published_at IS NULL
           ORDER BY created_at, id
           LIMIT $1
           FOR UPDATE SKIP LOCKED`,
          OUTBOX_BATCH_SIZE,
        );
        for (const row of rows) {
          await this.messaging.publish(row.type, row.payload, {
            messageId: row.id,
            correlationId: row.correlation_id ?? undefined,
          });
        }
        if (rows.length > 0) {
          await tx.$executeRawUnsafe(
            `UPDATE outbox_message SET published_at = now() WHERE id = ANY($1::uuid[])`,
            rows.map((row) => row.id),
          );
        }
        return rows.length;
      },
      { timeout: 15_000 },
    );
  }
}

@Module({ providers: [OutboxRelay], exports: [OutboxRelay] })
export class OutboxModule {}
