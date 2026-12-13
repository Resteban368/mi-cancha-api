/**
 * Datos de un informe de pagos del negocio, ya listos para pintar. Los
 * renderizadores (PDF y Excel) solo reciben esto: no saben de Prisma.
 */
export const PAYMENTS_REPORT_FORMATS = ['pdf', 'xlsx'] as const;
export type PaymentsReportFormat = (typeof PAYMENTS_REPORT_FORMATS)[number];

/** Qué cubre un pago: la cancha, los consumos o ambos. */
export type PaymentKind = 'RESERVA' | 'CONSUMO' | 'MIXTO';

export const KIND_LABELS: Record<PaymentKind, string> = {
  RESERVA: 'Reserva',
  CONSUMO: 'Consumo',
  MIXTO: 'Reserva + consumo',
};

export interface PaymentsReportRow {
  receivedAt: Date;
  customer: string;
  kind: PaymentKind;
  /** Cancha y hora de la reserva, o «Venta» si no tuvo reserva. */
  detail: string;
  concept: string;
  method: string;
  reference: string;
  /** Caja o persona que lo registró, o «Pago en línea». */
  registeredBy: string;
  amount: number;
  /** Parte del pago que fue para la cancha. */
  courtAmount: number;
  /** Parte del pago que fue para consumos o ventas. */
  productsAmount: number;
}

export interface PaymentsMethodTotal {
  method: string;
  count: number;
  amount: number;
  courtAmount: number;
  productsAmount: number;
}

export interface PaymentsReport {
  businessName: string;
  /** Días (AAAA-MM-DD, hora de Colombia) que cubre el informe. */
  from: string;
  to: string;
  /** Filtros usados, para que el informe diga qué se pidió. */
  filters: { method: string | null; customer: string | null };
  generatedAt: Date;
  rows: PaymentsReportRow[];
  totals: {
    count: number;
    amount: number;
    courtAmount: number;
    productsAmount: number;
    /** Lo devuelto en el periodo (no se suma al total). */
    refundedCount: number;
    refundedAmount: number;
  };
  byMethod: PaymentsMethodTotal[];
}

const moneyFormat = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  maximumFractionDigits: 2,
});
const dateTimeFormat = new Intl.DateTimeFormat('es-CO', {
  dateStyle: 'long',
  timeStyle: 'short',
  timeZone: 'America/Bogota',
});
const rowDateFormat = new Intl.DateTimeFormat('es-CO', {
  day: '2-digit',
  month: '2-digit',
  year: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'America/Bogota',
});
const dayFormat = new Intl.DateTimeFormat('es-CO', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

export const formatMoney = (value: number) => moneyFormat.format(value);
export const formatGeneratedAt = (date: Date) => dateTimeFormat.format(date);
export const formatRowDate = (date: Date) => rowDateFormat.format(date);

/** «13 de diciembre de 2026» a partir de AAAA-MM-DD. */
export function formatDay(day: string): string {
  return dayFormat.format(new Date(`${day}T00:00:00Z`));
}

/** «13 de diciembre de 2026» o «1 de diciembre de 2026 al 13 de diciembre de 2026». */
export function periodLabel(report: Pick<PaymentsReport, 'from' | 'to'>) {
  return report.from === report.to
    ? formatDay(report.from)
    : `${formatDay(report.from)} al ${formatDay(report.to)}`;
}

/** Nombre del archivo: pagos-mi-negocio-2026-12-13.pdf (o con el rango). */
export function paymentsReportFilename(
  report: PaymentsReport,
  format: PaymentsReportFormat,
): string {
  const slug = report.businessName
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const period =
    report.from === report.to ? report.from : `${report.from}_${report.to}`;
  return `pagos-${slug || 'negocio'}-${period}.${format}`;
}

/** Fecha de hoy (AAAA-MM-DD) en hora de Colombia. */
export function todayInBogota(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
  }).format(now);
}
