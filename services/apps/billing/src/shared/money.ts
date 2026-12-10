import { Prisma } from '../generated/prisma/client';

export function money(value: Prisma.Decimal): string {
  return value.toFixed(2);
}

export function dueOf(
  amount: Prisma.Decimal,
  credit: Prisma.Decimal,
): Prisma.Decimal {
  const due = amount.minus(credit);
  return due.isNegative() ? new Prisma.Decimal(0) : due;
}
