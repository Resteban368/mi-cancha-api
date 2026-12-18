import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BusinessesService } from '../../businesses/businesses.service.js';
import { Page, pageArgs } from '../../common/dto/page.dto.js';
import { round3, toQty } from '../../common/utils/quantity.js';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  PurchaseOrderStatus,
  StockMovementType,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { applyStockEntry } from '../stock.js';
import {
  PurchaseOrderDetailDto,
  PurchaseOrderDto,
  PurchaseOrderItemDto,
  PurchaseOrdersQueryDto,
  PurchaseOrderSummaryDto,
  PurchaseSuggestionDto,
  ReceivePurchaseOrderDto,
  SavePurchaseOrderDto,
} from './purchase-order.dto.js';

const OPEN: PurchaseOrderStatus[] = [
  PurchaseOrderStatus.PENDIENTE,
  PurchaseOrderStatus.PARCIAL,
];

const itemSelect = {
  productId: true,
  quantity: true,
  unitCost: true,
  receivedQuantity: true,
} satisfies Prisma.PurchaseOrderItemSelect;

type ItemRecord = Prisma.PurchaseOrderItemGetPayload<{
  select: typeof itemSelect;
}>;
type OrderRecord = Prisma.PurchaseOrderGetPayload<{
  include: { items: { select: typeof itemSelect } };
}>;

/**
 * Órdenes de compra: se piden productos a un proveedor y se reciben total o
 * parcialmente. Cada recepción entra al stock como una ENTRADA (mismo costo
 * promedio ponderado que la entrada manual) ligada a la orden.
 */
@Injectable()
export class PurchaseOrderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly businesses: BusinessesService,
  ) {}

  async create(
    ownerId: string,
    dto: SavePurchaseOrderDto,
  ): Promise<PurchaseOrderDetailDto> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const [supplier, actorName] = await Promise.all([
      this.resolveSupplier(businessId, dto.supplierId),
      this.userName(ownerId),
      this.requireProducts(businessId, dto),
    ]);
    const id = await this.prisma.$transaction(async (tx) => {
      // Bloquea el negocio para que dos órdenes a la vez no repitan número.
      await tx.$queryRaw`SELECT id FROM "Business" WHERE id = ${businessId} FOR UPDATE`;
      const last = await tx.purchaseOrder.aggregate({
        where: { businessId },
        _max: { number: true },
      });
      const order = await tx.purchaseOrder.create({
        data: {
          businessId,
          number: (last._max.number ?? 0) + 1,
          supplierId: supplier?.id,
          supplierName: supplier?.name,
          note: dto.note || null,
          expectedAt: dto.expectedAt ? new Date(dto.expectedAt) : null,
          createdById: ownerId,
          createdByName: actorName,
          items: {
            create: dto.items.map((i) => ({
              productId: i.productId,
              quantity: i.quantity,
              unitCost: i.unitCost,
            })),
          },
        },
        select: { id: true },
      });
      return order.id;
    });
    return this.detail(ownerId, id);
  }

  /** Cambia una orden que todavía no ha recibido nada (reemplaza sus líneas). */
  async update(
    ownerId: string,
    id: string,
    dto: SavePurchaseOrderDto,
  ): Promise<PurchaseOrderDetailDto> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const [supplier] = await Promise.all([
      this.resolveSupplier(businessId, dto.supplierId),
      this.requireProducts(businessId, dto),
    ]);
    await this.prisma.$transaction(async (tx) => {
      // Solo PENDIENTE: una vez que llega algo, las líneas ya no se reescriben.
      const claimed = await tx.purchaseOrder.updateMany({
        where: { id, businessId, status: PurchaseOrderStatus.PENDIENTE },
        data: {
          supplierId: supplier?.id ?? null,
          supplierName: supplier?.name ?? null,
          note: dto.note || null,
          expectedAt: dto.expectedAt ? new Date(dto.expectedAt) : null,
        },
      });
      if (claimed.count === 0) await this.throwNotEditable(businessId, id);
      await tx.purchaseOrderItem.deleteMany({ where: { orderId: id } });
      await tx.purchaseOrderItem.createMany({
        data: dto.items.map((i) => ({
          orderId: id,
          productId: i.productId,
          quantity: i.quantity,
          unitCost: i.unitCost,
        })),
      });
    });
    return this.detail(ownerId, id);
  }

  async list(
    ownerId: string,
    query: PurchaseOrdersQueryDto,
  ): Promise<Page<PurchaseOrderDto>> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const search = query.search?.trim();
    const number =
      search && /^#?\d+$/.test(search) ? Number(search.replace('#', '')) : null;
    const where: Prisma.PurchaseOrderWhereInput = {
      businessId,
      ...(query.status ? { status: query.status } : {}),
      ...(search
        ? {
            OR: [
              { supplierName: { contains: search, mode: 'insensitive' } },
              ...(number !== null ? [{ number }] : []),
            ],
          }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.purchaseOrder.count({ where }),
      this.prisma.purchaseOrder.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...pageArgs(query),
        include: { items: { select: itemSelect } },
      }),
    ]);
    return {
      items: rows.map(toOrderDto),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async detail(ownerId: string, id: string): Promise<PurchaseOrderDetailDto> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const order = await this.prisma.purchaseOrder.findFirst({
      where: { id, businessId },
      include: { items: { select: itemSelect } },
    });
    if (!order) throw new NotFoundException('La orden de compra no existe');
    const products = await this.prisma.product.findMany({
      where: { id: { in: order.items.map((i) => i.productId) } },
      select: {
        id: true,
        name: true,
        code: true,
        unit: {
          select: { id: true, code: true, name: true, abbreviation: true },
        },
      },
    });
    const byId = new Map(products.map((p) => [p.id, p]));
    const items = order.items
      .map((item): PurchaseOrderItemDto => {
        const product = byId.get(item.productId)!;
        const quantity = toQty(item.quantity);
        const received = toQty(item.receivedQuantity);
        const unitCost = Number(item.unitCost);
        return {
          productId: item.productId,
          productName: product.name,
          code: product.code,
          unit: product.unit,
          quantity,
          unitCost,
          receivedQuantity: received,
          pendingQuantity: round3(Math.max(0, quantity - received)),
          lineTotal: round2(quantity * unitCost),
        };
      })
      .sort((a, b) => a.productName.localeCompare(b.productName, 'es'));
    return { ...toOrderDto(order), items };
  }

  /** Recibe mercancía (total o parcial): cada línea entra al stock como ENTRADA. */
  async receive(
    ownerId: string,
    id: string,
    dto: ReceivePurchaseOrderDto,
  ): Promise<PurchaseOrderDetailDto> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const actorName = await this.userName(ownerId);
    const lines = mergeLines(dto.items);
    await this.prisma.$transaction(
      async (tx) => {
        // Bloquea la orden: dos recepciones a la vez no pasan de lo pedido.
        await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${id} AND "businessId" = ${businessId} FOR UPDATE`;
        const order = await tx.purchaseOrder.findFirst({
          where: { id, businessId },
          include: { items: { select: itemSelect } },
        });
        if (!order) throw new NotFoundException('La orden de compra no existe');
        if (!OPEN.includes(order.status)) {
          throw new ConflictException(
            order.status === PurchaseOrderStatus.RECIBIDA
              ? 'La orden ya se recibió completa'
              : 'La orden está cancelada',
          );
        }
        const byProduct = new Map(order.items.map((i) => [i.productId, i]));
        for (const line of lines) {
          const item = byProduct.get(line.productId);
          if (!item) {
            throw new BadRequestException(
              'Hay productos que no están en la orden',
            );
          }
          const pending = round3(
            toQty(item.quantity) - toQty(item.receivedQuantity),
          );
          if (line.quantity > pending) {
            const product = await tx.product.findUnique({
              where: { id: line.productId },
              select: { name: true },
            });
            throw new ConflictException(
              `De ${product?.name ?? 'un producto'} solo quedan ${pending} por recibir`,
            );
          }
        }
        const note = dto.note
          ? `Orden #${order.number}: ${dto.note}`
          : `Orden #${order.number}`;
        for (const line of lines) {
          const item = byProduct.get(line.productId)!;
          await applyStockEntry(tx, {
            businessId,
            productId: line.productId,
            quantity: line.quantity,
            unitCost: line.unitCost ?? Number(item.unitCost),
            supplierId: order.supplierId,
            purchaseOrderId: id,
            note,
            actor: { id: ownerId, name: actorName },
          });
          await tx.purchaseOrderItem.updateMany({
            where: { orderId: id, productId: line.productId },
            data: { receivedQuantity: { increment: line.quantity } },
          });
        }
        const after = await tx.purchaseOrderItem.findMany({
          where: { orderId: id },
          select: itemSelect,
        });
        const complete = after.every(
          (i) => toQty(i.receivedQuantity) >= toQty(i.quantity),
        );
        await tx.purchaseOrder.update({
          where: { id },
          data: complete
            ? {
                status: PurchaseOrderStatus.RECIBIDA,
                closedAt: new Date(),
                closedByName: actorName,
              }
            : { status: PurchaseOrderStatus.PARCIAL },
        });
      },
      { timeout: 60_000 },
    );
    return this.detail(ownerId, id);
  }

  /** Cancela lo que falta; lo que ya llegó se queda en el stock. */
  async cancel(ownerId: string, id: string): Promise<PurchaseOrderDetailDto> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const actorName = await this.userName(ownerId);
    const { count } = await this.prisma.purchaseOrder.updateMany({
      where: { id, businessId, status: { in: OPEN } },
      data: {
        status: PurchaseOrderStatus.CANCELADA,
        closedAt: new Date(),
        closedByName: actorName,
      },
    });
    if (count === 0) await this.throwNotOpen(businessId, id);
    return this.detail(ownerId, id);
  }

  /** Productos en o bajo su mínimo, con cuánto pedir (al doble del mínimo). */
  async suggestions(ownerId: string): Promise<PurchaseSuggestionDto[]> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const products = await this.prisma.product.findMany({
      where: {
        businessId,
        trackStock: true,
        isActive: true,
        minStock: { not: null },
      },
      select: {
        id: true,
        name: true,
        code: true,
        stock: true,
        minStock: true,
        avgCost: true,
        unit: {
          select: { id: true, code: true, name: true, abbreviation: true },
        },
      },
      orderBy: { name: 'asc' },
    });
    const low = products.filter((p) => toQty(p.stock) <= toQty(p.minStock)!);
    if (low.length === 0) return [];
    const ids = low.map((p) => p.id);
    const [open, entries] = await Promise.all([
      this.prisma.purchaseOrderItem.findMany({
        where: {
          productId: { in: ids },
          order: { businessId, status: { in: OPEN } },
        },
        select: { productId: true, quantity: true, receivedQuantity: true },
      }),
      this.prisma.stockMovement.findMany({
        where: {
          businessId,
          productId: { in: ids },
          type: StockMovementType.ENTRADA,
          supplierId: { not: null },
        },
        orderBy: { createdAt: 'desc' },
        select: {
          productId: true,
          supplierId: true,
          supplier: { select: { name: true } },
        },
      }),
    ]);
    const onOrder = new Map<string, number>();
    for (const i of open) {
      const pending = toQty(i.quantity) - toQty(i.receivedQuantity);
      onOrder.set(i.productId, (onOrder.get(i.productId) ?? 0) + pending);
    }
    const lastSupplier = new Map<
      string,
      { id: string | null; name: string | null }
    >();
    for (const e of entries) {
      if (!lastSupplier.has(e.productId)) {
        lastSupplier.set(e.productId, {
          id: e.supplierId,
          name: e.supplier?.name ?? null,
        });
      }
    }
    const result: PurchaseSuggestionDto[] = [];
    for (const p of low) {
      const stock = toQty(p.stock);
      const minStock = toQty(p.minStock)!;
      const pending = round3(onOrder.get(p.id) ?? 0);
      const suggested = round3(minStock * 2 - stock - pending);
      if (suggested <= 0) continue;
      const supplier = lastSupplier.get(p.id);
      result.push({
        productId: p.id,
        productName: p.name,
        code: p.code,
        unit: p.unit,
        stock,
        minStock,
        onOrder: pending,
        suggestedQuantity: suggested,
        unitCost: p.avgCost === null ? null : Number(p.avgCost),
        supplierId: supplier?.id ?? null,
        supplierName: supplier?.name ?? null,
      });
    }
    return result;
  }

  private async requireProducts(
    businessId: string,
    dto: SavePurchaseOrderDto,
  ): Promise<void> {
    const ids = dto.items.map((i) => i.productId);
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException('Un producto está repetido en la orden');
    }
    const found = await this.prisma.product.count({
      where: { businessId, id: { in: ids } },
    });
    if (found !== ids.length) {
      throw new NotFoundException('Hay productos que no existen');
    }
  }

  private async resolveSupplier(businessId: string, supplierId?: string) {
    if (!supplierId) return null;
    const supplier = await this.prisma.supplier.findFirst({
      where: { id: supplierId, businessId },
      select: { id: true, name: true },
    });
    if (!supplier) throw new NotFoundException('El proveedor no existe');
    return supplier;
  }

  private async requireOrder(businessId: string, id: string) {
    const order = await this.prisma.purchaseOrder.findFirst({
      where: { id, businessId },
      select: { status: true },
    });
    if (!order) throw new NotFoundException('La orden de compra no existe');
    return order;
  }

  private async throwNotEditable(
    businessId: string,
    id: string,
  ): Promise<never> {
    await this.requireOrder(businessId, id);
    throw new ConflictException(
      'Solo se puede editar una orden que todavía no ha recibido nada',
    );
  }

  private async throwNotOpen(businessId: string, id: string): Promise<never> {
    await this.requireOrder(businessId, id);
    throw new ConflictException('La orden ya está cerrada');
  }

  private async userName(userId: string): Promise<string | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { displayName: true },
    });
    return user?.displayName ?? null;
  }
}

/** Junta las líneas repetidas de un mismo producto en una sola. */
function mergeLines(lines: ReceivePurchaseOrderDto['items']) {
  const merged = new Map<
    string,
    { productId: string; quantity: number; unitCost?: number }
  >();
  for (const line of lines) {
    const current = merged.get(line.productId);
    if (current) {
      current.quantity = round3(current.quantity + line.quantity);
      current.unitCost = line.unitCost ?? current.unitCost;
    } else {
      merged.set(line.productId, { ...line });
    }
  }
  return [...merged.values()];
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function summarize(items: ItemRecord[]): PurchaseOrderSummaryDto {
  let orderedUnits = 0;
  let receivedUnits = 0;
  let total = 0;
  let receivedValue = 0;
  for (const i of items) {
    const quantity = toQty(i.quantity);
    const received = Math.min(toQty(i.receivedQuantity), quantity);
    const cost = Number(i.unitCost);
    orderedUnits += quantity;
    receivedUnits += received;
    total += quantity * cost;
    receivedValue += received * cost;
  }
  return {
    lines: items.length,
    orderedUnits: round3(orderedUnits),
    receivedUnits: round3(receivedUnits),
    total: round2(total),
    receivedValue: round2(receivedValue),
  };
}

function toOrderDto(order: OrderRecord): PurchaseOrderDto {
  return {
    id: order.id,
    number: order.number,
    status: order.status,
    supplierId: order.supplierId,
    supplierName: order.supplierName,
    note: order.note,
    expectedAt: order.expectedAt,
    createdByName: order.createdByName,
    createdAt: order.createdAt,
    closedAt: order.closedAt,
    summary: summarize(order.items),
  };
}
