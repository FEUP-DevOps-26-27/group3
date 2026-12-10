import type { Prisma } from '../generated/prisma/client';

export interface HeldItems {
  eventId: string;
  items: { ticketTypeId: string; quantity: number }[];
}

// Every transaction that changes `taken` locks the event first, so locks are
// always taken in the same order and cannot deadlock.
export async function lockEvent(
  tx: Prisma.TransactionClient,
  eventId: string,
): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM event_copy WHERE event_id = ${eventId} FOR UPDATE`;
}

export async function releaseHold(
  tx: Prisma.TransactionClient,
  { eventId, items }: HeldItems,
): Promise<void> {
  let total = 0;
  for (const { ticketTypeId, quantity } of items) {
    await tx.ticketType.update({
      where: { ticketTypeId },
      data: { held: { decrement: quantity } },
    });
    total += quantity;
  }
  await tx.eventCopy.update({
    where: { eventId },
    data: { taken: { decrement: total } },
  });
}

export function money(value: Prisma.Decimal | number | string): string {
  return typeof value === 'object'
    ? value.toFixed(2)
    : Number(value).toFixed(2);
}
