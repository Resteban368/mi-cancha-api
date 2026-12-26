import {
  discountAmountOf,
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
  /** Descuento por mes, en COP (promedio si es un descuento único sobre el total). */
  discountMonthly: number;
  /** Descuento de todo el cobro (todos los meses), en COP. */
  discountTotal: number;
  /** El descuento en palabras: «10 %», «Descuento fijo · Cliente nuevo». */
  discountLabel: string | null;
  /** Lo que paga al mes ya con módulos y descuento. */
  monthlyTotal: number;
  /** Lo que correspondía pagar por todos los meses, ya con el descuento. */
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

/**
 * Descuento acordado al registrar un cobro: solo vale para ese pago y reemplaza al fijo del
 * cliente. En COP se resta una vez del total de todos los meses; valor 0 = sin descuento.
 */
export interface OneOffDiscount {
  discountType: 'PERCENT' | 'AMOUNT';
  discountValue: number;
  discountReason?: string | null;
}

/** Lo que se descontó en un pago ya guardado; 0 en los pagos anteriores al desglose. */
export function discountTotalOf(payment: {
  planMonthly: number;
  salesModuleMonthly: number;
  months: number;
  totalDue: number;
}): number {
  const gross =
    (payment.planMonthly + payment.salesModuleMonthly) * payment.months;
  return gross > 0 ? gross - payment.totalDue : 0;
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
  oneOff?: OneOffDiscount | null;
}): BillBreakdown {
  const { months, oneOff } = input;
  const bill = monthlyBill(
    input.planMonthly,
    input.salesModuleEnabled,
    input.salesModulePrice,
    oneOff ? null : input.discount,
  );
  const gross = (input.planMonthly + bill.salesModulePrice) * months;
  const discountTotal = oneOff
    ? discountAmountOf(gross, oneOff)
    : bill.discountAmount * months;
  const totalDue = gross - discountTotal;
  return {
    planName: input.planName,
    courts: input.courts,
    months,
    planMonthly: input.planMonthly,
    salesModuleMonthly: bill.salesModulePrice,
    discountMonthly: Math.round(discountTotal / months),
    discountTotal,
    discountLabel:
      discountTotal > 0
        ? discountLabelOf(oneOff ?? input.discount ?? {})
        : null,
    monthlyTotal: Math.round(totalDue / months),
    totalDue,
  };
}
