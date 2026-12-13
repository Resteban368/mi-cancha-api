import ExcelJS from 'exceljs';
import {
  createPrismaMock,
  PrismaMock,
} from '../../../test/support/prisma-mock.js';
import type { BusinessesService } from '../../businesses/businesses.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  reportColumns,
  reportFilename,
  type InventoryReport,
} from './inventory-report.model.js';
import { renderInventoryPdf } from './inventory-report.pdf.js';
import { InventoryReportService } from './inventory-report.service.js';
import { renderInventoryXlsx } from './inventory-report.xlsx.js';

const generatedAt = new Date('2026-12-13T20:45:00Z'); // 3:45 p. m. en Colombia

function sample(overrides: Partial<InventoryReport> = {}): InventoryReport {
  return {
    type: 'valuation',
    includeSalePrice: true,
    businessName: 'Canchas El Golazo',
    generatedAt,
    rows: [
      {
        code: 'P-0001',
        name: 'Agua 600 ml',
        unit: 'und',
        quantity: 24,
        unitCost: 1_200,
        costTotal: 28_800,
        salePrice: 2_500,
        saleTotal: 60_000,
      },
      {
        code: 'P-0002',
        name: 'Hielo',
        unit: 'kg',
        quantity: 2.5,
        unitCost: null,
        costTotal: 0,
        salePrice: 5_000,
        saleTotal: 12_500,
      },
    ],
    totals: { costTotal: 28_800, saleTotal: 72_500 },
    ...overrides,
  };
}

describe('columnas del informe', () => {
  const keys = (r: InventoryReport) => reportColumns(r).map((c) => c.key);

  it('saldo: código, producto, unidad y cantidad', () => {
    expect(keys(sample({ type: 'balance', includeSalePrice: false }))).toEqual([
      'code',
      'name',
      'unit',
      'quantity',
    ]);
  });

  it('valoración: suma costo unitario y valor total', () => {
    expect(keys(sample({ includeSalePrice: false }))).toEqual([
      'code',
      'name',
      'unit',
      'quantity',
      'unitCost',
      'costTotal',
    ]);
  });

  it('valoración con precio de venta: suma precio y valor total de venta', () => {
    expect(keys(sample())).toEqual([
      'code',
      'name',
      'unit',
      'quantity',
      'unitCost',
      'costTotal',
      'salePrice',
      'saleTotal',
    ]);
  });
});

describe('nombre del archivo', () => {
  it('lleva el tipo, el negocio sin tildes y el día en hora de Colombia', () => {
    expect(
      reportFilename(sample({ businessName: 'Canchas "El Golazo" Ñ' }), 'pdf'),
    ).toBe('valoracion-inventario-canchas-el-golazo-n-2026-12-13.pdf');
    expect(
      reportFilename(sample({ type: 'balance', businessName: '***' }), 'xlsx'),
    ).toBe('saldo-inventario-negocio-2026-12-13.xlsx');
  });
});

describe('renderInventoryPdf', () => {
  it('genera un PDF válido', async () => {
    const pdf = await renderInventoryPdf(sample());
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.subarray(-6).toString()).toContain('%%EOF');
  });

  it('pagina cuando hay muchos productos', async () => {
    const base = sample().rows[0];
    const rows = Array.from({ length: 120 }, (_, i) => ({
      ...base,
      code: `P-${i}`,
    }));
    const pdf = await renderInventoryPdf(
      sample({ rows, type: 'balance', includeSalePrice: false }),
    );
    const pages = pdf.toString('latin1').match(/\/Type \/Page\b(?!s)/g) ?? [];
    expect(pages.length).toBeGreaterThan(2);
  });

  it('sin productos también genera el documento', async () => {
    const pdf = await renderInventoryPdf(
      sample({ rows: [], totals: { costTotal: 0, saleTotal: 0 } }),
    );
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  });
});

describe('renderInventoryXlsx', () => {
  async function read(report: InventoryReport) {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load((await renderInventoryXlsx(report)) as never);
    return workbook.worksheets[0];
  }

  it('deja números (no texto) y una fila de totales con fórmulas', async () => {
    const sheet = await read(sample());

    expect(sheet.getRow(5).values).toEqual(
      expect.arrayContaining(['Código', 'Producto', 'Valor total venta']),
    );
    const first = sheet.getRow(6);
    expect(first.getCell(1).value).toBe('P-0001');
    expect(first.getCell(4).value).toBe(24);
    expect(first.getCell(6).value).toBe(28_800);
    // Sin entradas registradas el costo unitario queda vacío, no en 0.
    expect(sheet.getRow(7).getCell(5).value).toBeNull();
    const total = sheet.getRow(9); // deja una fila en blanco
    expect(total.getCell(6).value).toMatchObject({ formula: 'SUM(F6:F7)' });
    expect(total.getCell(8).value).toMatchObject({ formula: 'SUM(H6:H7)' });
  });

  it('el saldo solo trae las 4 columnas', async () => {
    const sheet = await read(
      sample({ type: 'balance', includeSalePrice: false }),
    );
    expect(sheet.columnCount).toBe(4);
  });
});

describe('InventoryReportService', () => {
  let prisma: PrismaMock;
  let service: InventoryReportService;

  beforeEach(() => {
    prisma = createPrismaMock();
    prisma.business.findUniqueOrThrow.mockResolvedValue({
      name: 'Canchas El Golazo',
    });
    prisma.product.findMany.mockResolvedValue([
      {
        code: 'P-0001',
        name: 'Agua',
        stock: new Prisma.Decimal('24'),
        avgCost: new Prisma.Decimal('1200'),
        price: new Prisma.Decimal('2500'),
        unit: { abbreviation: 'und' },
      },
      {
        code: 'P-0002',
        name: 'Hielo',
        stock: new Prisma.Decimal('2.5'),
        avgCost: null,
        price: new Prisma.Decimal('5000'),
        unit: { abbreviation: 'kg' },
      },
    ]);
    service = new InventoryReportService(
      prisma as unknown as PrismaService,
      {
        requireSalesModule: vi.fn().mockResolvedValue('biz-1'),
      } as unknown as BusinessesService,
    );
  });

  it('solo trae los productos activos con control de inventario', async () => {
    await service.build('owner-1', 'balance', false);
    expect(prisma.product.findMany.mock.calls[0][0].where).toEqual({
      businessId: 'biz-1',
      trackStock: true,
      isActive: true,
    });
  });

  it('valora a costo promedio y a precio de venta, con totales', async () => {
    const report = await service.build(
      'owner-1',
      'valuation',
      true,
      generatedAt,
    );

    expect(report).toMatchObject({
      businessName: 'Canchas El Golazo',
      generatedAt,
      includeSalePrice: true,
      totals: { costTotal: 28_800, saleTotal: 72_500 },
    });
    expect(report.rows[1]).toMatchObject({
      unit: 'kg',
      quantity: 2.5,
      unitCost: null,
      costTotal: 0,
      saleTotal: 12_500,
    });
  });

  it('el precio de venta solo aplica a la valoración', async () => {
    const report = await service.build('owner-1', 'balance', true);
    expect(report.includeSalePrice).toBe(false);
  });

  it('entrega el archivo con su nombre y tipo', async () => {
    const pdf = await service.generate('owner-1', {
      type: 'balance',
      format: 'pdf',
      includeSalePrice: false,
    });
    expect(pdf.contentType).toBe('application/pdf');
    expect(pdf.filename).toMatch(
      /^saldo-inventario-canchas-el-golazo-.*\.pdf$/,
    );
    expect(pdf.buffer.subarray(0, 5).toString()).toBe('%PDF-');

    const xlsx = await service.generate('owner-1', {
      type: 'valuation',
      format: 'xlsx',
      includeSalePrice: true,
    });
    expect(xlsx.contentType).toContain('spreadsheetml');
    expect(xlsx.buffer.subarray(0, 2).toString()).toBe('PK');
  });
});
