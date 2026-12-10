import type { Prisma } from '../generated/prisma/client';

export async function enqueue(
  tx: Prisma.TransactionClient,
  type: string,
  payload: object,
  correlationId?: string,
): Promise<void> {
  await tx.outboxMessage.create({
    data: {
      type,
      payload: payload as Prisma.InputJsonValue,
      correlationId,
    },
  });
}
