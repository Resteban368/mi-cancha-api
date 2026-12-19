import { writeFileSync } from 'node:fs';
import type { CashSessionDto } from '../dto/cash.dto.js';
import type { CashReport } from './cash-report.model.js';
import { cashReportFilename } from './cash-report.model.js';
import { CashReportService } from './cash-report.service.js';
import { renderCashReportPdf } from './cash-report.pdf.js';

function session(
  n: number,
  over: Partial<CashSessionDto> = {},
): CashSessionDto {
  return {
    id: `s${n}`,
    openingCash: 50000,
    openingNote: 'Base del día',
    openedAt: new Date(`2026-12-1${n}T13:00:00Z`),
    openedByName: 'Ana',
    closedAt: new Date(`2026-12-1${n}T23:30:00Z`),
    closedByName: 'Luis',
    closingNote: null,
    expectedCash: 180000,
    countedCash: 178000,
    difference: -2000,
    methods: [
      { code: 'EFECTIVO', name: 'Efectivo', count: 5, amount: 150000 },
      { code: 'NEQUI', name: 'Nequi', count: 2, amount: 80000 },
    ],
    collected: 230000,
    expenses: [
      {
        id: 'e1',
        supplierId: null,
        supplierName: 'Distribuidora',
        amount: 20000,
        method: 'EFECTIVO',
        methodName: 'Efectivo',
        concept: 'Bebidas',
        createdAt: new Date('2026-12-11T18:00:00Z'),
        createdByName: 'Ana',
        voidedAt: null,
        voidReason: null,
      },
    ],
    expensesTotal: 20000,
    cashExpensesTotal: 20000,
    movements: [],
    cashInTotal: 0,
    cashOutTotal: 0,
    cuts: [],
    businessName: 'Canchas El Golazo',
    ...over,
  };
}

describe('informe de cierres de caja', () => {
  it('genera el PDF de un solo cierre con todo el turno', async () => {
    const report: CashReport = {
      businessName: 'Canchas El Golazo',
      generatedAt: new Date('2026-12-19T15:00:00Z'),
      sessions: [session(1)],
      detail: {
        payments: [
          {
            receivedAt: new Date('2026-12-11T15:00:00Z'),
            number: 12,
            customer: 'Mostrador',
            detail: 'Venta sin reserva',
            concept: 'Venta',
            method: 'Efectivo',
            registeredBy: 'Administrador',
            amount: 10000,
          },
        ],
        products: [{ name: 'Agua', quantity: 4, amount: 10000 }],
        salesCount: 1,
        salesTotal: 10000,
        voidedSalesCount: 1,
        voidedSalesTotal: 5000,
      },
    };
    const pdf = await renderCashReportPdf(report);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(cashReportFilename(report)).toBe(
      'cierre-caja-canchas-el-golazo-2026-12-11.pdf',
    );
    if (process.env.CASH_REPORT_OUT)
      writeFileSync(`${process.env.CASH_REPORT_OUT}/uno.pdf`, pdf);
  });

  it('genera el PDF de varios cierres sin detalle', async () => {
    const report: CashReport = {
      businessName: 'Canchas El Golazo',
      generatedAt: new Date('2026-12-19T15:00:00Z'),
      sessions: [session(1), session(2), session(3)],
      detail: null,
    };
    const pdf = await renderCashReportPdf(report);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(cashReportFilename(report)).toBe(
      'cierres-caja-canchas-el-golazo-2026-12-11_2026-12-13.pdf',
    );
    if (process.env.CASH_REPORT_OUT)
      writeFileSync(`${process.env.CASH_REPORT_OUT}/varios.pdf`, pdf);
  });

  it('con turnos de cajas múltiples muestra la caja de cada uno', async () => {
    const registers = new Map([
      ['s1', 'LA CANCHA'],
      ['s2', 'Caja 2'],
    ]);
    const many = await renderCashReportPdf({
      businessName: 'Canchas El Golazo',
      generatedAt: new Date('2026-12-19T15:00:00Z'),
      sessions: [session(1), session(2)],
      detail: null,
      registers,
    });
    const one = await renderCashReportPdf({
      businessName: 'Canchas El Golazo',
      generatedAt: new Date('2026-12-19T15:00:00Z'),
      sessions: [session(1)],
      detail: null,
      registers,
    });
    expect(many.subarray(0, 5).toString()).toBe('%PDF-');
    expect(one.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('buildFromShifts presenta cada turno como un cierre', async () => {
    const shift = {
      id: 'sh1',
      openingCash: 260000,
      openedAt: new Date('2026-12-18T23:35:00Z'),
      closedAt: new Date('2026-12-19T03:51:00Z'),
      closeType: 'FINAL',
      note: null,
      expectedCash: 573400,
      countedCash: 573400,
      difference: 0,
      summary: [
        { code: 'EFECTIVO', name: 'Efectivo', count: 3, amount: 313400 },
      ],
      employee: { name: 'Jhan Muñoz' },
      session: { registerId: 'r1', register: { name: 'LA CANCHA' } },
      expenses: [],
      movements: [],
    };
    const prisma = {
      cashShift: { findMany: async () => [shift] },
      business: { findUniqueOrThrow: async () => ({ name: 'Negocio' }) },
      payment: { findMany: async () => [] },
      sale: { findMany: async () => [] },
    };
    const service = new CashReportService(
      prisma as never,
      { requireSalesModule: async () => 'b1' } as never,
    );
    const report = await service.buildFromShifts('u1', ['sh1']);
    expect(report.sessions[0].collected).toBe(313400);
    expect(report.sessions[0].closedByName).toBe('Jhan Muñoz · cierre final');
    expect(report.registers?.get('sh1')).toBe('LA CANCHA');
    expect(report.detail?.payments).toEqual([]);
    await expect(
      service.buildFromShifts('u1', ['sh1', 'otro']),
    ).rejects.toThrow('no existe');
  });
});
