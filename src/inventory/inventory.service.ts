import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BusinessesService } from '../businesses/businesses.service.js';
import { Page, pageArgs } from '../common/dto/page.dto.js';
import { dayRange } from '../common/utils/day-range.js';
import { round3, toQty } from '../common/utils/quantity.js';
import type { Prisma } from '../generated/prisma/client.js';
import { StockMovementType } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { isLowStock } from '../sales/sales.service.js';
import {
  InventoryDto,
  InventoryValuationCategoryDto,
  InventoryValuationDto,
  InventoryVariationDto,
  InventoryVariationItemDto,
  InventoryVariationQueryDto,
  StockAdjustmentDto,
  StockEntryDto,
  StockMovementDto,
  StockMovementsQueryDto,
} from './dto/inventory.dto.js';

const movementInclude = {
  product: { select: { name: true } },
  supplier: { select: { name: true } },
} satisfies Prisma.StockMovementInclude;

type MovementRecord = Prisma.StockMovementGetPayload<{
  include: typeof movementInclude;
}>;

/**
 * Inventario de productos: existencias, entradas de mercancía, ajustes por
 * conteo físico e historial. Las ventas descuentan y las anulaciones
 * devuelven (ver stock.ts).
 */
@Injectable()
export class InventoryService {
  private readonly utcOffset: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly businesses: BusinessesService,
    config: ConfigService,
  ) {
    this.utcOffset = config.getOrThrow<string>('APP_UTC_OFFSET');
  }

  async overview(ownerId: string): Promise<InventoryDto> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const products = await this.prisma.product.findMany({
      where: { businessId, isActive: true },
      orderBy: { name: 'asc' },
      take: 200,
      include: {
        unit: {
          select: { id: true, code: true, name: true, abbreviation: true },
        },
      },
    });
    const items = products.map((p) => ({
      id: p.id,
      code: p.code,
      unit: p.unit,
      name: p.name,
      category: p.category,
      price: Number(p.price),
      trackStock: p.trackStock,
      stock: toQty(p.stock),
      minStock: toQty(p.minStock),
      lowStock: isLowStock(p),
    }));
    const tracked = items.filter((i) => i.trackStock);
    return {
      items,
      tracked: tracked.length,
      low: tracked.filter((i) => i.lowStock && i.stock > 0).length,
      out: tracked.filter((i) => i.stock <= 0).length,
    };
  }

  /** Entrada de mercancía: suma al stock (y activa su control si no lo tenía). */
  async addEntry(
    ownerId: string,
    dto: StockEntryDto,
  ): Promise<StockMovementDto> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const [product, supplier, actorName] = await Promise.all([
      this.requireProduct(businessId, dto.productId),
      dto.supplierId
        ? this.prisma.supplier.findFirst({
            where: { id: dto.supplierId, businessId },
            select: { id: true },
          })
        : null,
      this.userName(ownerId),
    ]);
    if (dto.supplierId && !supplier) {
      throw new NotFoundException('El proveedor no existe');
    }
    const movement = await this.prisma.$transaction(async (tx) => {
      const current = await tx.product.findUniqueOrThrow({
        where: { id: product.id },
        select: { stock: true, avgCost: true },
      });
      const currentStock = toQty(current.stock);
      const newStock = round3(currentStock + dto.quantity);
      // Costo promedio ponderado: pondera el costo que ya había (si lo hay)
      // por las unidades que quedaban, con el costo y las unidades que entran.
      const priorCost = current.avgCost ? Number(current.avgCost) : 0;
      const newAvgCost = round2(
        (currentStock * priorCost + dto.quantity * dto.unitCost) / newStock,
      );
      const updated = await tx.product.update({
        where: { id: product.id },
        data: { stock: newStock, avgCost: newAvgCost, trackStock: true },
        select: { stock: true },
      });
      return tx.stockMovement.create({
        data: {
          businessId,
          productId: product.id,
          type: StockMovementType.ENTRADA,
          quantity: dto.quantity,
          stockAfter: updated.stock,
          unitCost: dto.unitCost,
          supplierId: supplier?.id,
          note: dto.note || null,
          createdById: ownerId,
          createdByName: actorName,
        },
        include: movementInclude,
      });
    });
    return toMovementDto(movement);
  }

  /** Ajuste por conteo físico: deja el stock en el valor contado. */
  async adjust(
    ownerId: string,
    dto: StockAdjustmentDto,
  ): Promise<StockMovementDto> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const [, actorName] = await Promise.all([
      this.requireProduct(businessId, dto.productId),
      this.userName(ownerId),
    ]);
    const movement = await this.prisma.$transaction(async (tx) => {
      const current = await tx.product.findUniqueOrThrow({
        where: { id: dto.productId },
        select: { stock: true },
      });
      const delta = round3(dto.stock - toQty(current.stock));
      if (delta === 0) {
        throw new ConflictException('El stock ya está en ese valor');
      }
      await tx.product.update({
        where: { id: dto.productId },
        data: { stock: dto.stock, trackStock: true },
      });
      return tx.stockMovement.create({
        data: {
          businessId,
          productId: dto.productId,
          type: StockMovementType.AJUSTE,
          quantity: delta,
          stockAfter: dto.stock,
          note: dto.reason,
          createdById: ownerId,
          createdByName: actorName,
        },
        include: movementInclude,
      });
    });
    return toMovementDto(movement);
  }

  /** Reporte de variación de existencias por producto en un rango de fechas. */
  async variation(
    ownerId: string,
    query: InventoryVariationQueryDto,
  ): Promise<InventoryVariationDto> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const from = dayRange(query.from, this.utcOffset).from;
    const to = dayRange(query.to, this.utcOffset).to;
    const products = await this.prisma.product.findMany({
      where: {
        businessId,
        trackStock: true,
        ...(query.productId ? { id: query.productId } : {}),
      },
      select: { id: true, name: true, category: true, stock: true },
      orderBy: { name: 'asc' },
    });
    if (products.length === 0) {
      return { from: query.from, to: query.to, items: [] };
    }
    const productIds = products.map((p) => p.id);
    const [afterRange, inRange] = await Promise.all([
      this.prisma.stockMovement.groupBy({
        by: ['productId'],
        where: {
          businessId,
          productId: { in: productIds },
          createdAt: { gte: to },
        },
        _sum: { quantity: true },
      }),
      this.prisma.stockMovement.groupBy({
        by: ['productId', 'type'],
        where: {
          businessId,
          productId: { in: productIds },
          createdAt: { gte: from, lt: to },
        },
        _sum: { quantity: true },
      }),
    ]);
    const afterByProduct = new Map(
      afterRange.map((r) => [r.productId, toQty(r._sum.quantity ?? 0)]),
    );
    const inRangeByProduct = new Map<
      string,
      Partial<Record<StockMovementType, number>>
    >();
    for (const row of inRange) {
      const byType = inRangeByProduct.get(row.productId) ?? {};
      byType[row.type] = toQty(row._sum.quantity ?? 0);
      inRangeByProduct.set(row.productId, byType);
    }
    const items: InventoryVariationItemDto[] = products.map((p) => {
      const afterQty = afterByProduct.get(p.id) ?? 0;
      const byType = inRangeByProduct.get(p.id) ?? {};
      const entries = byType[StockMovementType.ENTRADA] ?? 0;
      const salesDelta = byType[StockMovementType.VENTA] ?? 0;
      const adjustments = byType[StockMovementType.AJUSTE] ?? 0;
      const cancellations = byType[StockMovementType.ANULACION] ?? 0;
      const inRangeTotal = round3(
        entries + salesDelta + adjustments + cancellations,
      );
      const finalStock = round3(toQty(p.stock) - afterQty);
      const initialStock = round3(finalStock - inRangeTotal);
      return {
        productId: p.id,
        productName: p.name,
        category: p.category,
        initialStock,
        entries,
        sales: -salesDelta,
        adjustments,
        cancellations,
        finalStock,
      };
    });
    return { from: query.from, to: query.to, items };
  }

  /** Valorización del inventario: costo y venta por producto, categoría y total. */
  async valuation(ownerId: string): Promise<InventoryValuationDto> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const products = await this.prisma.product.findMany({
      where: { businessId, trackStock: true, isActive: true },
      select: {
        id: true,
        name: true,
        category: true,
        stock: true,
        avgCost: true,
        price: true,
      },
      orderBy: { name: 'asc' },
    });
    const byCategory = new Map<
      string,
      { costValue: number; saleValue: number; items: typeof products }
    >();
    for (const p of products) {
      const bucket = byCategory.get(p.category) ?? {
        costValue: 0,
        saleValue: 0,
        items: [],
      };
      bucket.items.push(p);
      byCategory.set(p.category, bucket);
    }
    const categories: InventoryValuationCategoryDto[] = [];
    let totalCostValue = 0;
    let totalSaleValue = 0;
    for (const [category, bucket] of byCategory) {
      const items = bucket.items.map((p) => {
        const avgCost = p.avgCost === null ? null : Number(p.avgCost);
        const stock = toQty(p.stock);
        const costValue = round2(stock * (avgCost ?? 0));
        const saleValue = round2(stock * Number(p.price));
        return {
          productId: p.id,
          productName: p.name,
          category: p.category,
          stock,
          avgCost,
          costValue,
          price: Number(p.price),
          saleValue,
        };
      });
      const costValue = round2(items.reduce((s, i) => s + i.costValue, 0));
      const saleValue = round2(items.reduce((s, i) => s + i.saleValue, 0));
      categories.push({
        category: category as InventoryValuationCategoryDto['category'],
        costValue,
        saleValue,
        items,
      });
      totalCostValue += costValue;
      totalSaleValue += saleValue;
    }
    return {
      categories,
      totalCostValue: round2(totalCostValue),
      totalSaleValue: round2(totalSaleValue),
    };
  }

  async movements(
    ownerId: string,
    query: StockMovementsQueryDto,
  ): Promise<Page<StockMovementDto>> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const where = { businessId, productId: query.productId };
    const [items, total] = await Promise.all([
      this.prisma.stockMovement.findMany({
        where,
        include: movementInclude,
        orderBy: { createdAt: 'desc' },
        ...pageArgs(query),
      }),
      this.prisma.stockMovement.count({ where }),
    ]);
    return {
      items: items.map(toMovementDto),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  private async requireProduct(businessId: string, id: string) {
    const product = await this.prisma.product.findFirst({
      where: { id, businessId },
      select: { id: true },
    });
    if (!product) throw new NotFoundException('El producto no existe');
    return product;
  }

  private async userName(userId: string): Promise<string | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { displayName: true },
    });
    return user?.displayName ?? null;
  }
}

function toMovementDto(m: MovementRecord): StockMovementDto {
  return {
    id: m.id,
    productId: m.productId,
    productName: m.product.name,
    type: m.type,
    quantity: toQty(m.quantity),
    stockAfter: toQty(m.stockAfter),
    unitCost: m.unitCost === null ? null : Number(m.unitCost),
    supplierName: m.supplier?.name ?? null,
    note: m.note,
    createdByName: m.createdByName,
    createdAt: m.createdAt,
  };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
