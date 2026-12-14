import { BadRequestException } from '@nestjs/common';

/** Máximo de métodos distintos en un mismo pago dividido. */
export const MAX_PAYMENT_LINES = 5;

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * Ajusta la última parte cuando las partes difieren del total solo por el
 * redondeo a pesos que hace la app al sumar productos con decimales (hasta
 * medio peso por producto). Una diferencia mayor se deja para que
 * [assertValidLines] la rechace.
 */
export function absorbRounding<T extends { amount: number }>(
  lines: T[],
  total: number,
  maxDiff: number,
): T[] {
  const diff = round2(total - lines.reduce((sum, l) => sum + l.amount, 0));
  if (diff === 0 || Math.abs(diff) > maxDiff) return lines;
  const last = lines[lines.length - 1];
  if (last.amount + diff <= 0) return lines;
  return [
    ...lines.slice(0, -1),
    { ...last, amount: round2(last.amount + diff) },
  ];
}

/**
 * Valida las partes de un pago dividido: sin repetir método, y, si se pide,
 * que sumen exactamente [expectedTotal].
 */
export function assertValidLines(
  lines: { method: string; amount: number }[],
  expectedTotal?: number,
): void {
  const methods = lines.map((l) => l.method.toUpperCase());
  if (new Set(methods).size !== methods.length) {
    throw new BadRequestException(
      'Cada método de pago puede aparecer una sola vez en un pago dividido',
    );
  }
  if (expectedTotal !== undefined) {
    const sum = round2(lines.reduce((total, l) => total + l.amount, 0));
    if (sum !== round2(expectedTotal)) {
      throw new BadRequestException(
        `Las partes del pago suman ${sum} y el total es ${round2(expectedTotal)}`,
      );
    }
  }
}
