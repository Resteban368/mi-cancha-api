export type PaymentMethod = 'TRANSFERENCIA' | 'EFECTIVO' | 'NEQUI' | 'DAVIPLATA' | 'BRE_B';

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  TRANSFERENCIA: 'Transferencia bancaria',
  EFECTIVO: 'Efectivo',
  NEQUI: 'Nequi',
  DAVIPLATA: 'Daviplata',
  BRE_B: 'Bre-B',
};

export interface SubscriptionPayment {
  id: string;
  number: number;
  businessId: string;
  businessName: string;
  amount: number;
  method: PaymentMethod;
  account: string | null;
  reference: string | null;
  paidAt: string;
  months: number;
  periodStart: string;
  periodEnd: string;
  planName: string;
  /** Desglose al pagar; en pagos anteriores al desglose todo va en 0 (`totalDue` 0). */
  courts: number | null;
  planMonthly: number;
  salesModuleMonthly: number;
  discountMonthly: number;
  discountTotal: number;
  discountLabel: string | null;
  /** Lo que correspondía pagar por todos los meses; `amount` es lo que se pagó. */
  totalDue: number;
  note: string | null;
  createdAt: string;
}

/** Cuánto corresponde cobrar a un cliente por N meses, desglosado. */
export interface PaymentQuote {
  businessId: string;
  businessName: string;
  needsPlan: boolean;
  currentPlanName: string | null;
  planName: string | null;
  courts: number | null;
  activeCourts: number;
  months: number;
  planMonthly: number;
  salesModuleMonthly: number;
  discountMonthly: number;
  discountTotal: number;
  discountLabel: string | null;
  monthlyTotal: number;
  currentMonthly: number | null;
  fixedDiscountType: 'PERCENT' | 'AMOUNT' | null;
  fixedDiscountValue: number | null;
  totalDue: number;
}

export interface SubscriptionPaymentPage {
  items: SubscriptionPayment[];
  total: number;
  page: number;
  pageSize: number;
  totalAmount: number;
}

export type DueState = 'DUE_SOON' | 'GRACE' | 'EXPIRED' | 'TRIAL_ENDING' | 'TRIAL_EXPIRED';

export interface DueClient {
  businessId: string;
  businessName: string;
  ownerName: string;
  phone: string | null;
  planName: string;
  monthlyTotal: number;
  dueDate: string;
  daysLeft: number;
  state: DueState;
  lastPaymentAt: string | null;
}

export interface InactiveClient {
  businessId: string;
  businessName: string;
  ownerName: string;
  phone: string | null;
  planName: string;
  nextPayment: string;
  isTrial: boolean;
  activeCourts: number;
  lastReservationAt: string | null;
  lastSaleAt: string | null;
  lastLoginAt: string | null;
  daysInactive: number;
  reasons: ('NO_ACTIVITY' | 'NO_COURTS')[];
}

export interface BillingOverview {
  summary: {
    dueSoon: number;
    inGrace: number;
    expired: number;
    trialEnding: number;
    inactive: number;
    collectedThisMonth: number;
    expectedDue: number;
  };
  upcoming: DueClient[];
  inactive: InactiveClient[];
}
