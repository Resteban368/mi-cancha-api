/**
 * Datos del informe de cierres de caja, ya listos para pintar. El renderizador
 * (PDF) solo recibe esto: no sabe de Prisma.
 */
import type { CashSessionDto } from '../dto/cash.dto.js';

export interface CashReportPayment {
  receivedAt: Date;
  number: number;
  customer: string;
  detail: string;
  concept: string;
  method: string;
  registeredBy: string;
  amount: number;
}

export interface CashReportProduct {
  name: string;
  quantity: number;
  amount: number;
}

/** Todo lo que se procesó en un turno (solo cuando el informe es de un cierre). */
export interface CashReportDetail {
  payments: CashReportPayment[];
  products: CashReportProduct[];
  salesCount: number;
  salesTotal: number;
  voidedSalesCount: number;
  voidedSalesTotal: number;
}

export interface CashReport {
  businessName: string;
  generatedAt: Date;
  /** Cierres incluidos, del más antiguo al más reciente. */
  sessions: CashSessionDto[];
  /** Solo con un único cierre. */
  detail: CashReportDetail | null;
  /** Cajas múltiples: nombre de la caja de cada turno (por id de turno). */
  registers?: Map<string, string>;
}

export const formatQuantity = (value: number) =>
  new Intl.NumberFormat('es-CO', { maximumFractionDigits: 3 }).format(value);

/** Nombre del archivo: cierre-caja-mi-negocio-2026-12-13.pdf (o cierres-caja-… con varios). */
export function cashReportFilename(report: CashReport): string {
  const slug = report.businessName
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const day = (d: Date | null) =>
    d
      ? new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(
          d,
        )
      : '';
  const first = report.sessions[0];
  const last = report.sessions[report.sessions.length - 1];
  const from = day(first.openedAt);
  const to = day(last.closedAt);
  if (report.sessions.length === 1) {
    return `cierre-caja-${slug || 'negocio'}-${to}.pdf`;
  }
  return `cierres-caja-${slug || 'negocio'}-${from}_${to}.pdf`;
}
