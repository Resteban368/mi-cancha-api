import type { Prisma } from '../../generated/prisma/client.js';

/** Las existencias y ventas guardan hasta 3 decimales (2,5 kg; 0,125 L). */
export const QUANTITY_DECIMALS = 3;

/** Redondea a los decimales que guarda la base, para que 0,1 + 0,2 sea 0,3. */
export function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Cantidad de la base (Decimal) como número. */
export function toQty(value: Prisma.Decimal | number): number;
export function toQty(
  value: Prisma.Decimal | number | null | undefined,
): number | null;
export function toQty(
  value: Prisma.Decimal | number | null | undefined,
): number | null {
  return value === null || value === undefined ? null : round3(Number(value));
}
