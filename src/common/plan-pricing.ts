import type { PrismaService } from '../prisma/prisma.service.js';

/** Más canchas que esto ya no salen de la tabla: se acuerda un plan a medida. */
export const MAX_PRICED_COURTS = 20;

/** Precio mensual según las canchas contratadas; la posición 0 de la tabla es 1 cancha. */
export function priceForCourts(courtPrices: number[], courts: number): number {
  const price = courtPrices[courts - 1];
  if (price === undefined) {
    throw new RangeError(`Sin precio para ${courts} canchas`);
  }
  return price;
}

/** La tabla completa, para mostrarla en el panel admin y en la landing. */
export function courtPriceTable(
  courtPrices: number[],
): { courts: number; monthlyPrice: number }[] {
  return courtPrices.map((monthlyPrice, i) => ({
    courts: i + 1,
    monthlyPrice,
  }));
}

interface PricedSubscription {
  courts: number | null;
  plan: {
    monthlyPrice: number;
    courtLimit: number;
    pricedByCourts: boolean;
    courtPrices: number[];
  };
}

/** Lo que paga y lo que puede usar el negocio: el plan por canchas manda sobre la fila del plan. */
export function subscriptionTerms(subscription: PricedSubscription): {
  monthlyPrice: number;
  courtLimit: number;
} {
  const { courts, plan } = subscription;
  if (plan.pricedByCourts && courts !== null) {
    return {
      monthlyPrice: priceForCourts(plan.courtPrices, courts),
      courtLimit: courts,
    };
  }
  return { monthlyPrice: plan.monthlyPrice, courtLimit: plan.courtLimit };
}

/** Precio de lista vigente del módulo Ventas e inventario. */
export async function salesModuleListPrice(
  prisma: Pick<PrismaService, 'billingSettings'>,
): Promise<number> {
  const settings = await prisma.billingSettings.findUnique({
    where: { id: 1 },
    select: { salesModulePrice: true },
  });
  return settings?.salesModulePrice ?? 0;
}

/** Descuento pactado sobre el total mensual: porcentaje (1 a 100) o valor fijo en COP. */
export interface SubscriptionDiscount {
  discountType: 'PERCENT' | 'AMOUNT' | null;
  discountValue: number | null;
}

/** Lo que se descuenta de [subtotal] en COP; nunca más que el subtotal ni menos que 0. */
export function discountAmountOf(
  subtotal: number,
  discount?: Partial<SubscriptionDiscount> | null,
): number {
  const { discountType, discountValue } = discount ?? {};
  if (!discountType || !discountValue || discountValue <= 0 || subtotal <= 0) {
    return 0;
  }
  const amount =
    discountType === 'PERCENT'
      ? Math.round((subtotal * Math.min(discountValue, 100)) / 100)
      : discountValue;
  return Math.min(amount, subtotal);
}

/**
 * Lo que paga el negocio al mes. El módulo solo se cobra sobre un plan de
 * pago, nunca en prueba, y el descuento se resta del plan + módulo.
 */
export function monthlyBill(
  planPrice: number,
  salesModuleEnabled: boolean,
  salesModuleListPrice: number,
  discount?: Partial<SubscriptionDiscount> | null,
): {
  salesModulePrice: number;
  discountAmount: number;
  totalMonthlyPrice: number;
} {
  const salesModulePrice =
    salesModuleEnabled && planPrice > 0 ? salesModuleListPrice : 0;
  const subtotal = planPrice + salesModulePrice;
  const discountAmount = discountAmountOf(subtotal, discount);
  return {
    salesModulePrice,
    discountAmount,
    totalMonthlyPrice: subtotal - discountAmount,
  };
}
