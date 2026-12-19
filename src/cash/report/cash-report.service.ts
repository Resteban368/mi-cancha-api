import { Injectable, NotFoundException } from '@nestjs/common';
import { BusinessesService } from '../../businesses/businesses.service.js';
import {
  PaymentConcept,
  PaymentStatus,
  SaleStatus,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { sessionInclude, toDto } from '../cash.service.js';
import type { CashMethodDto, CashSessionDto } from '../dto/cash.dto.js';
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

  async generate(
    ownerId: string,
    ids: string[],
    source: 'sessions' | 'shifts' = 'sessions',
  ): Promise<GeneratedCashReport> {
    const report =
      source === 'shifts'
        ? await this.buildFromShifts(ownerId, ids)
        : await this.build(ownerId, ids);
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

  /** Turnos de cajero (cajas múltiples): cada turno se presenta como un cierre. */
  async buildFromShifts(
    ownerId: string,
    ids: string[],
    now = new Date(),
  ): Promise<CashReport> {
    const unique = [...new Set(ids)];
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const [shifts, business] = await Promise.all([
      this.prisma.cashShift.findMany({
        where: {
          id: { in: unique },
          closedAt: { not: null },
          session: { businessId },
        },
        include: {
          employee: { select: { name: true } },
          session: {
            select: { registerId: true, register: { select: { name: true } } },
          },
          expenses: {
            include: { method: { select: { code: true, name: true } } },
            orderBy: { createdAt: 'desc' },
          },
          movements: { orderBy: { createdAt: 'desc' } },
        },
        orderBy: { openedAt: 'asc' },
      }),
      this.prisma.business.findUniqueOrThrow({
        where: { id: businessId },
        select: { name: true },
      }),
    ]);
    if (shifts.length !== unique.length) {
      throw new NotFoundException('Alguno de los cierres no existe');
    }
    const registers = new Map<string, string>();
    const sessions: CashSessionDto[] = shifts.map((s) => {
      registers.set(s.id, s.session.register.name);
      const methods = (s.summary as unknown as CashMethodDto[] | null) ?? [];
      const expenses = s.expenses.map((e) => ({
        id: e.id,
        supplierId: e.supplierId,
        supplierName: e.supplierName,
        amount: Number(e.amount),
        method: e.method.code,
        methodName: e.method.name,
        concept: e.concept,
        createdAt: e.createdAt,
        createdByName: e.createdByName,
        voidedAt: e.voidedAt,
        voidReason: e.voidReason,
      }));
      const movements = s.movements.map((m) => ({
        id: m.id,
        type: m.type,
        amount: Number(m.amount),
        reason: m.reason,
        createdAt: m.createdAt,
        createdByName: m.createdByName,
        voidedAt: m.voidedAt,
        voidReason: m.voidReason,
      }));
      const live = expenses.filter((e) => !e.voidedAt);
      const moves = movements.filter((m) => !m.voidedAt);
      const sum = (xs: { amount: number }[]) =>
        round2(xs.reduce((t, x) => t + x.amount, 0));
      const closeLabel =
        s.closeType === 'FINAL'
          ? 'cierre final'
          : s.closeType === 'PARCIAL'
            ? 'entrega parcial'
            : '';
      return {
        id: s.id,
        openingCash: Number(s.openingCash),
        openingNote: null,
        openedAt: s.openedAt,
        openedByName: s.employee.name,
        closedAt: s.closedAt,
        closedByName: closeLabel
          ? `${s.employee.name} · ${closeLabel}`
          : s.employee.name,
        closingNote: s.note,
        expectedCash: Number(s.expectedCash ?? 0),
        countedCash: s.countedCash === null ? null : Number(s.countedCash),
        difference: s.difference === null ? null : Number(s.difference),
        methods,
        collected: round2(methods.reduce((t, m) => t + m.amount, 0)),
        expenses,
        expensesTotal: sum(live),
        cashExpensesTotal: sum(live.filter((e) => e.method === 'EFECTIVO')),
        movements,
        cashInTotal: sum(moves.filter((m) => m.type === 'INGRESO')),
        cashOutTotal: sum(moves.filter((m) => m.type === 'RETIRO')),
        cuts: [],
        businessName: business.name,
      };
    });
    const detail =
      shifts.length === 1
        ? await this.detail(
            businessId,
            shifts[0].openedAt,
            shifts[0].closedAt!,
            shifts[0].session.registerId,
          )
        : null;
    return {
      businessName: business.name,
      generatedAt: now,
      sessions,
      detail,
      registers,
    };
  }

  /**
   * Lo cobrado y vendido entre la apertura y el cierre (mismo rango que el cierre).
   * Con [registerId] (cajas múltiples) solo lo cobrado en esa caja.
   */
  private async detail(
    businessId: string,
    from: Date,
    to: Date,
    registerId?: string,
  ): Promise<CashReportDetail> {
    const range = { gte: from, lt: to };
    const payments = await this.prisma.payment.findMany({
      where: {
        businessId,
        status: PaymentStatus.APPROVED,
        receivedAt: range,
        ...(registerId && { registerId }),
      },
      include: {
        method: { select: { name: true } },
        register: { select: { name: true } },
        reservation: {
          select: { start: true, court: { select: { name: true } } },
        },
      },
      orderBy: { receivedAt: 'asc' },
    });
    // Caja clásica: las ventas del turno. Cajas múltiples: las que cobró esa caja.
    const saleIds = payments.flatMap((p) => p.saleId ?? []);
    const sales = await this.prisma.sale.findMany({
      where: registerId
        ? { businessId, id: { in: saleIds } }
        : { businessId, createdAt: range },
      select: { status: true, total: true, items: true },
    });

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
