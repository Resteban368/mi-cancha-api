import { BadRequestException } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { vi } from 'vitest';
import {
  createPrismaMock,
  PrismaMock,
} from '../../../test/support/prisma-mock.js';
import type { BusinessesService } from '../../businesses/businesses.service.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { PaymentsService } from '../payments.service.js';
import {
  paymentsReportFilename,
  periodLabel,
  todayInBogota,
  type PaymentsReport,
} from './payments-report.model.js';
import { renderPaymentsPdf } from './payments-report.pdf.js';
import { PaymentsReportService } from './payments-report.service.js';
import { renderPaymentsXlsx } from './payments-report.xlsx.js';

const generatedAt = new Date('2026-12-13T20:45:00Z');

function sample(over: Partial<PaymentsReport> = {}): PaymentsReport {
  return {
    businessName: 'Canchas El Golazo',
    from: '2026-12-13',
    to: '2026-12-13',
    filters: { method: null, customer: null },
    generatedAt,
    rows: [
      {
        receivedAt: new Date('2026-12-13T15:10:00Z'),
        customer: 'Camilo Méndez',
        kind: 'MIXTO',
        detail: 'Cancha 1 · 13/12 18:00',
        concept: 'Saldo',
        method: 'Nequi',
        reference: 'N-123',
        registeredBy: 'Caja 1',
        amount: 100_000,
        courtAmount: 80_000,
        productsAmount: 20_000,
      },
      {
        receivedAt: new Date('2026-12-13T16:30:00Z'),
        customer: 'Laura',
        kind: 'CONSUMO',
        detail: 'Venta sin reserva',
        concept: 'Venta',
        method: 'Efectivo',
        reference: '',
        registeredBy: 'Administrador',
        amount: 15_000,
        courtAmount: 0,
        productsAmount: 15_000,
      },
    ],
    totals: {
      count: 2,
      amount: 115_000,
      courtAmount: 80_000,
      productsAmount: 35_000,
      refundedCount: 1,
      refundedAmount: 30_000,
    },
    byMethod: [
      {
        method: 'Nequi',
        count: 1,
        amount: 100_000,
        courtAmount: 80_000,
        productsAmount: 20_000,
      },
      {
        method: 'Efectivo',
        count: 1,
        amount: 15_000,
        courtAmount: 0,
        productsAmount: 15_000,
      },
    ],
    ...over,
  };
}

describe('modelo del informe de pagos', () => {
  it('el periodo se escribe como un día o como un rango', () => {
    expect(periodLabel({ from: '2026-12-13', to: '2026-12-13' })).toBe(
      '13 de diciembre de 2026',
    );
    expect(periodLabel({ from: '2026-12-01', to: '2026-12-13' })).toBe(
      '1 de diciembre de 2026 al 13 de diciembre de 2026',
    );
  });

  it('el nombre del archivo lleva el negocio y el día o el rango', () => {
    expect(
      paymentsReportFilename(
        sample({ businessName: 'Canchas "El Golazo" Ñ' }),
        'pdf',
      ),
    ).toBe('pagos-canchas-el-golazo-n-2026-12-13.pdf');
    expect(paymentsReportFilename(sample({ from: '2026-12-01' }), 'xlsx')).toBe(
      'pagos-canchas-el-golazo-2026-12-01_2026-12-13.xlsx',
    );
  });

  it('hoy se cuenta en hora de Colombia', () => {
    // 02:00 UTC del 14 sigue siendo 13 a las 9 p. m. en Colombia.
    expect(todayInBogota(new Date('2026-12-14T02:00:00Z'))).toBe('2026-12-13');
  });
});

describe('renderPaymentsPdf', () => {
  it('genera un PDF válido', async () => {
    const pdf = await renderPaymentsPdf(sample());
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.subarray(-6).toString()).toContain('%%EOF');
  });

  it('sin pagos también genera el PDF', async () => {
    const pdf = await renderPaymentsPdf(
      sample({
        rows: [],
        byMethod: [],
        totals: {
          count: 0,
          amount: 0,
          courtAmount: 0,
          productsAmount: 0,
          refundedCount: 0,
          refundedAmount: 0,
        },
      }),
    );
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('con muchos pagos pagina', async () => {
    const base = sample().rows[0];
    const rows = Array.from({ length: 120 }, (_, i) => ({
      ...base,
      customer: `Cliente ${i}`,
    }));
    const pdf = await renderPaymentsPdf(sample({ rows }));
    const pages = pdf.toString('latin1').match(/\/Type \/Page\b(?!s)/g) ?? [];
    expect(pages.length).toBeGreaterThan(2);
  });
});

describe('renderPaymentsXlsx', () => {
  async function load(report: PaymentsReport) {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load((await renderPaymentsXlsx(report)) as never);
    return workbook;
  }

  it('el detalle lleva números y fechas reales y el total por fórmula', async () => {
    const workbook = await load(sample());
    const sheet = workbook.getWorksheet('Pagos')!;
    const first = sheet.getRow(7);
    expect(first.getCell(2).value).toBe('Camilo Méndez');
    expect(first.getCell(1).value).toBeInstanceOf(Date);
    expect(first.getCell(9).value).toBe(80_000);
    expect(first.getCell(11).value).toBe(100_000);
    const total = sheet.getRow(10);
    expect(total.getCell(11).value).toMatchObject({
      formula: 'SUM(K7:K8)',
      result: 115_000,
    });
    expect(total.getCell(1).value).toBe('Total · 2 pagos');
  });

  it('la hoja Resumen trae los totales por método y las devoluciones', async () => {
    const sheet = (await load(sample())).getWorksheet('Resumen')!;
    expect(sheet.getRow(4).getCell(1).value).toBe('Nequi');
    expect(sheet.getRow(4).getCell(5).value).toBe(100_000);
    expect(sheet.getRow(7).getCell(5).value).toBe(115_000);
    expect(sheet.getRow(9).getCell(5).value).toBe(30_000);
  });
});

describe('PaymentsReportService', () => {
  let prisma: PrismaMock;
  let service: PaymentsReportService;
  const splits = vi.fn();

  const payment = (over: Record<string, unknown> = {}) => ({
    id: 'p1',
    amount: 100_000,
    status: 'APPROVED',
    receivedAt: new Date('2026-12-13T15:10:00Z'),
    reservationId: 'r1',
    saleId: null,
    customerName: 'Camilo Méndez',
    concept: 'SALDO',
    reference: 'N-1',
    registeredByBusiness: true,
    method: { name: 'Nequi' },
    register: { name: 'Caja 1' },
    reservation: {
      start: new Date('2026-12-13T23:00:00Z'),
      court: { name: 'Cancha 1' },
    },
    ...over,
  });

  beforeEach(() => {
    prisma = createPrismaMock();
    splits.mockReset();
    prisma.business.findUniqueOrThrow.mockResolvedValue({
      name: 'Canchas El Golazo',
    });
    prisma.payment.aggregate.mockResolvedValue({
      _count: { _all: 1 },
      _sum: { amount: 30_000 },
    });
    prisma.paymentMethod.findUnique.mockResolvedValue({ name: 'Nequi' });
    service = new PaymentsReportService(
      prisma as unknown as PrismaService,
      {
        requireBusinessId: vi.fn().mockResolvedValue('biz-1'),
      } as unknown as BusinessesService,
      { splits } as unknown as PaymentsService,
    );
  });

  it('separa lo de cancha y lo de consumo, y totaliza por método', async () => {
    prisma.payment.findMany.mockResolvedValue([
      payment(),
      payment({
        id: 'p2',
        amount: 15_000,
        reservationId: null,
        saleId: 's1',
        concept: 'VENTA',
        customerName: 'Venta de mostrador',
        reference: null,
        method: { name: 'Efectivo' },
        register: null,
        registeredByBusiness: true,
        reservation: null,
      }),
      payment({
        id: 'p3',
        amount: 50_000,
        registeredByBusiness: false,
        register: null,
      }),
    ]);
    splits.mockResolvedValue(
      new Map([
        ['p1', { court: 80_000, products: 20_000 }],
        ['p2', { court: 0, products: 15_000 }],
        ['p3', { court: 50_000, products: 0 }],
      ]),
    );

    const report = await service.build('owner-1', {
      from: '2026-12-13',
      to: '2026-12-13',
    });

    expect(report.rows[1].customer).toBe('Mostrador');
    expect(report.rows.map((r) => [r.kind, r.registeredBy, r.detail])).toEqual([
      ['MIXTO', 'Caja 1', expect.stringContaining('Cancha 1')],
      ['CONSUMO', 'Administrador', 'Venta sin reserva'],
      ['RESERVA', 'Pago en línea', expect.stringContaining('Cancha 1')],
    ]);
    expect(report.totals).toEqual({
      count: 3,
      amount: 165_000,
      courtAmount: 130_000,
      productsAmount: 35_000,
      refundedCount: 1,
      refundedAmount: 30_000,
    });
    expect(report.byMethod).toEqual([
      {
        method: 'Nequi',
        count: 2,
        amount: 150_000,
        courtAmount: 130_000,
        productsAmount: 20_000,
      },
      {
        method: 'Efectivo',
        count: 1,
        amount: 15_000,
        courtAmount: 0,
        productsAmount: 15_000,
      },
    ]);
  });

  it('consulta el día en hora de Colombia y solo pagos aprobados', async () => {
    prisma.payment.findMany.mockResolvedValue([]);
    splits.mockResolvedValue(new Map());

    await service.build('owner-1', { from: '2026-12-13', to: '2026-12-14' });

    const { where } = prisma.payment.findMany.mock.calls[0][0];
    expect(where.status).toBe('APPROVED');
    expect(where.receivedAt.gte).toEqual(new Date('2026-12-13T05:00:00.000Z'));
    expect(where.receivedAt.lte).toEqual(new Date('2026-12-15T04:59:59.999Z'));
    expect(prisma.payment.aggregate.mock.calls[0][0].where.status).toBe(
      'REFUNDED',
    );
  });

  it('aplica los filtros de método y cliente y los muestra en el informe', async () => {
    prisma.payment.findMany.mockResolvedValue([]);
    splits.mockResolvedValue(new Map());

    const report = await service.build('owner-1', {
      from: '2026-12-13',
      to: '2026-12-13',
      method: 'NEQUI',
      customer: ' camilo ',
    });

    const { where } = prisma.payment.findMany.mock.calls[0][0];
    expect(where.method).toEqual({ code: 'NEQUI' });
    expect(where.customerName).toEqual({
      contains: 'camilo',
      mode: 'insensitive',
    });
    expect(report.filters).toEqual({ method: 'Nequi', customer: 'camilo' });
  });

  it('valida el rango de fechas', async () => {
    await expect(
      service.build('owner-1', { from: '2026-12-14', to: '2026-12-13' }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.build('owner-1', { from: '2025-01-01', to: '2026-12-13' }),
    ).rejects.toThrow(/máximo 366 días/);
    await expect(
      service.build('owner-1', { from: '2026-13-45', to: '2026-13-45' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('genera el PDF y el Excel', async () => {
    prisma.payment.findMany.mockResolvedValue([payment()]);
    splits.mockResolvedValue(
      new Map([['p1', { court: 100_000, products: 0 }]]),
    );

    const pdf = await service.generate('owner-1', {
      from: '2026-12-13',
      to: '2026-12-13',
      format: 'pdf',
    });
    expect(pdf.contentType).toBe('application/pdf');
    expect(pdf.filename).toBe('pagos-canchas-el-golazo-2026-12-13.pdf');
    expect(pdf.buffer.subarray(0, 5).toString()).toBe('%PDF-');

    const xlsx = await service.generate('owner-1', {
      from: '2026-12-13',
      to: '2026-12-13',
      format: 'xlsx',
    });
    expect(xlsx.contentType).toContain('spreadsheetml');
    expect(xlsx.buffer.subarray(0, 2).toString()).toBe('PK');
  });
});
