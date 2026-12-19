import { Injectable, NotFoundException } from '@nestjs/common';
import { BusinessesService } from '../../businesses/businesses.service.js';
import {
  PaymentConcept,
  PaymentStatus,
  SaleStatus,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { sessionInclude, toDto } from '../cash.service.js';
import {
  cashReportFilename,
  type CashReport,
  type CashReportDetail,
  type CashReportPayment,
  type CashReportProduct,
} from './cash-report.model.js';
import { renderCashReportPdf } from './cash-report.pdf.js';

export interface GeneratedCashReport {
  filename: string;
  contentType: string;
  buffer: Buffer;
}

const CONCEPT_LABELS: Record<PaymentConcept, string> = {
  ANTICIPO: 'Anticipo',
  SALDO: 'Saldo',
  TOTAL: 'Pago total',
  VENTA: 'Venta',
};

const WALK_IN_CUSTOMER = 'Venta de mostrador';

/**
 * Informe de cierres de caja del negocio. Con un solo cierre trae todo lo que
 * se procesó en el turno (pagos, productos, proveedores, movimientos); con
 * varios, el resumen de cada cierre.
 */
@Injectable()
export class CashReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly businesses: BusinessesService,
  ) {}

  async generate(ownerId: string, ids: string[]): Promise<GeneratedCashReport> {
    const report = await this.build(ownerId, ids);
    return {
      filename: cashReportFilename(report),
      contentType: 'application/pdf',
      buffer: await renderCashReportPdf(report),
    };
  }

  async build(
    ownerId: string,
    ids: string[],
    now = new Date(),
  ): Promise<CashReport> {
    const unique = [...new Set(ids)];
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const records = await this.prisma.cashSession.findMany({
      where: { id: { in: unique }, businessId, closedAt: { not: null } },
      include: sessionInclude,
      orderBy: { openedAt: 'asc' },
    });
    if (records.length !== unique.length) {
      throw new NotFoundException('Alguno de los cierres no existe');
    }
    const sessions = records.map((r) => toDto(r));
    const detail =
      records.length === 1
        ? await this.detail(
            businessId,
            records[0].openedAt,
            records[0].closedAt!,
          )
        : null;
    return {
      businessName: records[0].business.name,
      generatedAt: now,
      sessions,
      detail,
    };
  }

  /** Lo cobrado y vendido entre la apertura y el cierre (mismo rango que el cierre). */
  private async detail(
    businessId: string,
    from: Date,
    to: Date,
  ): Promise<CashReportDetail> {
    const range = { gte: from, lt: to };
    const [payments, sales] = await Promise.all([
      this.prisma.payment.findMany({
        where: {
          businessId,
          status: PaymentStatus.APPROVED,
          receivedAt: range,
        },
        include: {
          method: { select: { name: true } },
          register: { select: { name: true } },
          reservation: {
            select: { start: true, court: { select: { name: true } } },
          },
        },
        orderBy: { receivedAt: 'asc' },
      }),
      this.prisma.sale.findMany({
        where: { businessId, createdAt: range },
        select: { status: true, total: true, items: true },
      }),
    ]);

    const rows: CashReportPayment[] = payments.map((p) => ({
      receivedAt: p.receivedAt,
      number: p.number,
      customer:
        p.customerName === WALK_IN_CUSTOMER ? 'Mostrador' : p.customerName,
      detail: p.reservation
        ? `${p.reservation.court.name} · ${formatSlot(p.reservation.start)}`
        : p.concept === PaymentConcept.VENTA
          ? 'Venta sin reserva'
          : 'Sin reserva',
      concept: CONCEPT_LABELS[p.concept],
      method: p.method.name,
      registeredBy: p.register
        ? p.register.name
        : p.registeredByBusiness
          ? 'Administrador'
          : 'Pago en línea',
      amount: Number(p.amount),
    }));

    const products = new Map<string, CashReportProduct>();
    let salesCount = 0;
    let salesTotal = 0;
    let voidedSalesCount = 0;
    let voidedSalesTotal = 0;
    for (const sale of sales) {
      if (sale.status === SaleStatus.VOIDED) {
        voidedSalesCount += 1;
        voidedSalesTotal += Number(sale.total);
        continue;
      }
      salesCount += 1;
      salesTotal += Number(sale.total);
      for (const item of sale.items) {
        const entry = products.get(item.productName) ?? {
          name: item.productName,
          quantity: 0,
          amount: 0,
        };
        entry.quantity =
          Math.round((entry.quantity + Number(item.quantity)) * 1000) / 1000;
        entry.amount = round2(entry.amount + Number(item.subtotal));
        products.set(item.productName, entry);
      }
    }

    return {
      payments: rows,
      products: [...products.values()].sort((a, b) => b.amount - a.amount),
      salesCount,
      salesTotal: round2(salesTotal),
      voidedSalesCount,
      voidedSalesTotal: round2(voidedSalesTotal),
    };
  }
}

function formatSlot(start: Date): string {
  return new Intl.DateTimeFormat('es-CO', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'America/Bogota',
  }).format(start);
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
