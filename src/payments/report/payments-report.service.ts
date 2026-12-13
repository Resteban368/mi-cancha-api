import { BadRequestException, Injectable } from '@nestjs/common';
import { BusinessesService } from '../../businesses/businesses.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PaymentConcept, PaymentStatus } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { PaymentsService } from '../payments.service.js';
import {
  paymentsReportFilename,
  type PaymentKind,
  type PaymentsMethodTotal,
  type PaymentsReport,
  type PaymentsReportFormat,
  type PaymentsReportRow,
} from './payments-report.model.js';
import { renderPaymentsPdf } from './payments-report.pdf.js';
import { renderPaymentsXlsx } from './payments-report.xlsx.js';

export interface GeneratedPaymentsReport {
  filename: string;
  contentType: string;
  buffer: Buffer;
}

const CONTENT_TYPES: Record<PaymentsReportFormat, string> = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

/** Máximo de días que cubre un informe, para no armar PDFs gigantes. */
export const MAX_REPORT_DAYS = 366;

const CONCEPT_LABELS: Record<PaymentConcept, string> = {
  ANTICIPO: 'Anticipo',
  SALDO: 'Saldo',
  TOTAL: 'Pago total',
  VENTA: 'Venta',
};

/** Bogotá no tiene horario de verano: siempre UTC−5. */
const BOGOTA_OFFSET = '-05:00';

const reportInclude = {
  method: { select: { name: true } },
  register: { select: { name: true } },
  reservation: { select: { start: true, court: { select: { name: true } } } },
} satisfies Prisma.PaymentInclude;

/**
 * Informe de pagos del negocio de un día o de un rango de fechas: cada pago
 * aprobado con lo que fue para la cancha y lo que fue para consumos, y los
 * totales por método. En PDF o Excel.
 */
const WALK_IN_CUSTOMER = 'Venta de mostrador';

@Injectable()
export class PaymentsReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly businesses: BusinessesService,
    private readonly payments: PaymentsService,
  ) {}

  async generate(
    ownerId: string,
    input: {
      from: string;
      to: string;
      format: PaymentsReportFormat;
      method?: string;
      customer?: string;
    },
  ): Promise<GeneratedPaymentsReport> {
    const report = await this.build(ownerId, input);
    const buffer =
      input.format === 'pdf'
        ? await renderPaymentsPdf(report)
        : await renderPaymentsXlsx(report);
    return {
      filename: paymentsReportFilename(report, input.format),
      contentType: CONTENT_TYPES[input.format],
      buffer,
    };
  }

  async build(
    ownerId: string,
    input: { from: string; to: string; method?: string; customer?: string },
    now = new Date(),
  ): Promise<PaymentsReport> {
    const start = new Date(`${input.from}T00:00:00.000${BOGOTA_OFFSET}`);
    const end = new Date(`${input.to}T23:59:59.999${BOGOTA_OFFSET}`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      throw new BadRequestException('Las fechas no son válidas');
    }
    if (start > end) {
      throw new BadRequestException('«Desde» no puede ser después de «Hasta»');
    }
    if (end.getTime() - start.getTime() > MAX_REPORT_DAYS * 86_400_000) {
      throw new BadRequestException(
        `El informe cubre máximo ${MAX_REPORT_DAYS} días`,
      );
    }

    const businessId = await this.businesses.requireBusinessId(ownerId);
    const customer = input.customer?.trim() || null;
    const filters: Prisma.PaymentWhereInput = {
      businessId,
      receivedAt: { gte: start, lte: end },
      ...(input.method && { method: { code: input.method } }),
      ...(customer && {
        customerName: { contains: customer, mode: 'insensitive' },
      }),
    };

    const [approved, refunded, methodName] = await Promise.all([
      this.prisma.payment.findMany({
        where: { ...filters, status: PaymentStatus.APPROVED },
        include: reportInclude,
        orderBy: { receivedAt: 'asc' },
      }),
      this.prisma.payment.aggregate({
        where: { ...filters, status: PaymentStatus.REFUNDED },
        _count: { _all: true },
        _sum: { amount: true },
      }),
      input.method
        ? this.prisma.paymentMethod.findUnique({
            where: { code: input.method },
            select: { name: true },
          })
        : Promise.resolve(null),
    ]);
    const [business, splits] = await Promise.all([
      this.prisma.business.findUniqueOrThrow({
        where: { id: businessId },
        select: { name: true },
      }),
      this.payments.splits(businessId, approved),
    ]);

    const rows: PaymentsReportRow[] = approved.map((p) => {
      const split = splits.get(p.id);
      const amount = Number(p.amount);
      const courtAmount = split?.court ?? amount;
      const productsAmount = split?.products ?? 0;
      const kind: PaymentKind =
        productsAmount === 0
          ? 'RESERVA'
          : courtAmount === 0
            ? 'CONSUMO'
            : 'MIXTO';
      return {
        receivedAt: p.receivedAt,
        // «Venta de mostrador» no cabe en la columna: se abrevia.
        customer:
          p.customerName === WALK_IN_CUSTOMER ? 'Mostrador' : p.customerName,
        kind,
        detail: p.reservation
          ? `${p.reservation.court.name} · ${formatSlot(p.reservation.start)}`
          : p.concept === PaymentConcept.VENTA
            ? 'Venta sin reserva'
            : 'Sin reserva',
        concept: CONCEPT_LABELS[p.concept],
        method: p.method.name,
        reference: p.reference ?? '',
        registeredBy: p.register
          ? p.register.name
          : p.registeredByBusiness
            ? 'Administrador'
            : 'Pago en línea',
        amount,
        courtAmount: round2(courtAmount),
        productsAmount: round2(productsAmount),
      };
    });

    const byMethod = new Map<string, PaymentsMethodTotal>();
    for (const r of rows) {
      const total = byMethod.get(r.method) ?? {
        method: r.method,
        count: 0,
        amount: 0,
        courtAmount: 0,
        productsAmount: 0,
      };
      total.count += 1;
      total.amount = round2(total.amount + r.amount);
      total.courtAmount = round2(total.courtAmount + r.courtAmount);
      total.productsAmount = round2(total.productsAmount + r.productsAmount);
      byMethod.set(r.method, total);
    }

    return {
      businessName: business.name,
      from: input.from,
      to: input.to,
      filters: { method: methodName?.name ?? input.method ?? null, customer },
      generatedAt: now,
      rows,
      totals: {
        count: rows.length,
        amount: round2(rows.reduce((sum, r) => sum + r.amount, 0)),
        courtAmount: round2(rows.reduce((sum, r) => sum + r.courtAmount, 0)),
        productsAmount: round2(
          rows.reduce((sum, r) => sum + r.productsAmount, 0),
        ),
        refundedCount: refunded._count._all,
        refundedAmount: Number(refunded._sum.amount ?? 0),
      },
      byMethod: [...byMethod.values()].sort((a, b) => b.amount - a.amount),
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
