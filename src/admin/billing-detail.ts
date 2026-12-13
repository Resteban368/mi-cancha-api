import {
  monthlyBill,
  type SubscriptionDiscount,
} from '../common/plan-pricing.js';

/** Desglose de lo que corresponde cobrar por un plan: por mes y por todos los meses. */
export interface BillBreakdown {
  planName: string;
  /** Canchas contratadas; null en un plan que no se cobra por canchas. */
  courts: number | null;
  months: number;
  /** Precio mensual del plan solo, en COP. */
  planMonthly: number;
  /** Módulo Ventas e inventario por mes (0 si no lo tiene o el plan es gratis). */
  salesModuleMonthly: number;
  /** Descuento por mes, en COP. */
  discountMonthly: number;
  /** El descuento en palabras: «10 %», «Descuento fijo · Cliente nuevo». */
  discountLabel: string | null;
  /** Lo que paga al mes ya con módulos y descuento. */
  monthlyTotal: number;
  /** monthlyTotal × months: lo que correspondía pagar. */
  totalDue: number;
}

export function discountLabelOf(
  discount: Partial<SubscriptionDiscount> & { discountReason?: string | null },
): string | null {
  const { discountType, discountValue, discountReason } = discount;
  if (!discountType || !discountValue) return null;
  const base =
    discountType === 'PERCENT' ? `${discountValue} %` : 'Descuento fijo';
  const reason = discountReason?.trim();
  return reason ? `${base} · ${reason}` : base;
}

export function breakdownOf(input: {
  planName: string;
  courts: number | null;
  months: number;
  planMonthly: number;
  salesModuleEnabled: boolean;
  salesModulePrice: number;
  discount?:
    (Partial<SubscriptionDiscount> & { discountReason?: string | null }) | null;
}): BillBreakdown {
  const bill = monthlyBill(
    input.planMonthly,
    input.salesModuleEnabled,
    input.salesModulePrice,
    input.discount,
  );
  return {
    planName: input.planName,
    courts: input.courts,
    months: input.months,
    planMonthly: input.planMonthly,
    salesModuleMonthly: bill.salesModulePrice,
    discountMonthly: bill.discountAmount,
    discountLabel:
      bill.discountAmount > 0 ? discountLabelOf(input.discount ?? {}) : null,
    monthlyTotal: bill.totalMonthlyPrice,
    totalDue: bill.totalMonthlyPrice * input.months,
  };
}
