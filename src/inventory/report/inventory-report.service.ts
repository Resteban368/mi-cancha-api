import { Injectable } from '@nestjs/common';
import { BusinessesService } from '../../businesses/businesses.service.js';
import { toQty } from '../../common/utils/quantity.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { renderInventoryPdf } from './inventory-report.pdf.js';
import {
  reportFilename,
  type InventoryReport,
  type InventoryReportFormat,
  type InventoryReportRow,
  type InventoryReportType,
} from './inventory-report.model.js';
import { renderInventoryXlsx } from './inventory-report.xlsx.js';

export interface GeneratedReport {
  filename: string;
  contentType: string;
  buffer: Buffer;
}

const CONTENT_TYPES: Record<InventoryReportFormat, string> = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

/**
 * Informes descargables del inventario: saldo (cuánto hay) y valoración
 * (cuánto cuesta lo que hay), en PDF o Excel. Solo entran los productos
 * activos que llevan control de existencias.
 */
@Injectable()
export class InventoryReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly businesses: BusinessesService,
  ) {}

  async generate(
    ownerId: string,
    input: {
      type: InventoryReportType;
      format: InventoryReportFormat;
      includeSalePrice: boolean;
    },
  ): Promise<GeneratedReport> {
    const report = await this.build(
      ownerId,
      input.type,
      input.includeSalePrice,
    );
    const buffer =
      input.format === 'pdf'
        ? await renderInventoryPdf(report)
        : await renderInventoryXlsx(report);
    return {
      filename: reportFilename(report, input.format),
      contentType: CONTENT_TYPES[input.format],
      buffer,
    };
  }

  async build(
    ownerId: string,
    type: InventoryReportType,
    includeSalePrice: boolean,
    now = new Date(),
  ): Promise<InventoryReport> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const [business, products] = await Promise.all([
      this.prisma.business.findUniqueOrThrow({
        where: { id: businessId },
        select: { name: true },
      }),
      this.prisma.product.findMany({
        where: { businessId, trackStock: true, isActive: true },
        select: {
          code: true,
          name: true,
          stock: true,
          avgCost: true,
          price: true,
          unit: { select: { abbreviation: true } },
        },
        orderBy: [{ code: 'asc' }, { name: 'asc' }],
      }),
    ]);

    const rows: InventoryReportRow[] = products.map((p) => {
      const quantity = toQty(p.stock);
      const unitCost = p.avgCost === null ? null : Number(p.avgCost);
      const salePrice = Number(p.price);
      return {
        code: p.code ?? '',
        name: p.name,
        unit: p.unit.abbreviation,
        quantity,
        unitCost,
        costTotal: round2(quantity * (unitCost ?? 0)),
        salePrice,
        saleTotal: round2(quantity * salePrice),
      };
    });
    return {
      type,
      // El precio de venta solo existe en la valoración.
      includeSalePrice: type === 'valuation' && includeSalePrice,
      businessName: business.name,
      generatedAt: now,
      rows,
      totals: {
        costTotal: round2(rows.reduce((sum, r) => sum + r.costTotal, 0)),
        saleTotal: round2(rows.reduce((sum, r) => sum + r.saleTotal, 0)),
      },
    };
  }
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
