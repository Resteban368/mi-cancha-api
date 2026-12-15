import { ConflictException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { PaymentStatus } from '../generated/prisma/enums.js';

const round2 = (value: number): number => Math.round(value * 100) / 100;

const memberSelect = {
  id: true,
  totalPrice: true,
  consumptionsTotal: true,
  payments: {
    where: { status: PaymentStatus.APPROVED },
    select: { amount: true },
  },
} satisfies Prisma.ReservationSelect;

const money = (value: number): string =>
  `$${Math.round(value).toLocaleString('es-CO')}`;

/**
 * Cuánto falta por pagar de una reserva (con sus consumos). Si es de varias
 * canchas, se pagan como una sola: el saldo es el del grupo.
 *
 * Bloquea la fila de la reserva (y las de su grupo) hasta que termine la
 * transacción: dos cobros a la vez, como un doble toque, se hacen en fila y el
 * segundo ve lo que pagó el primero.
 */
export async function lockedReservationBalance(
  tx: Prisma.TransactionClient,
  businessId: string,
  reservationId: string,
): Promise<number | null> {
  const found = await tx.reservation.findFirst({
    where: { id: reservationId, businessId },
    select: { id: true, group: { select: { reservations: { select: { id: true } } } } },
  });
  if (!found) return null;
  const ids = [
    ...new Set([found.id, ...(found.group?.reservations.map((m) => m.id) ?? [])]),
  ].sort();
  // Un cambio nulo basta para tomar el bloqueo de escritura de la fila.
  await tx.reservation.updateMany({
    where: { id: { in: ids }, businessId },
    data: { consumptionsTotal: { increment: 0 } },
  });
  const members = await tx.reservation.findMany({
    where: { id: { in: ids }, businessId },
    select: memberSelect,
  });
  const owed = members.reduce(
    (sum, m) => sum + Number(m.totalPrice) + Number(m.consumptionsTotal),
    0,
  );
  const paid = members
    .flatMap((m) => m.payments)
    .reduce((sum, p) => sum + Number(p.amount), 0);
  return round2(owed - paid);
}

/**
 * Rechaza el cobro si la reserva ya está pagada o si el monto supera el saldo:
 * solo se puede pagar todo el saldo o una parte (queda un restante).
 */
export function assertFitsBalance(balance: number, amount: number): void {
  if (balance <= 0) {
    throw new ConflictException(
      'La reserva ya está pagada: no admite más pagos',
    );
  }
  if (round2(amount) > balance) {
    throw new ConflictException(
      `El pago supera el saldo de la reserva: solo debe ${money(balance)}`,
    );
  }
}
