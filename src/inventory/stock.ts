import { ConflictException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { round3, toQty } from '../common/utils/quantity.js';
import { StockMovementType } from '../generated/prisma/enums.js';

type Tx = Prisma.TransactionClient;

export interface StockActor {
  id: string | null;
  name: string | null;
}

/**
 * Descuenta del stock las unidades vendidas de los productos que llevan
 * control de existencias y deja el movimiento VENTA ligado a la venta.
 * Lanza 409 si alguno no alcanza (no se vende más de lo que hay).
 */
export async function takeStockForSale(
  tx: Tx,
  input: {
    businessId: string;
    saleId: string;
    lines: { productId: string; productName: string; quantity: number }[];
    actor: StockActor;
  },
): Promise<void> {
  const tracked = await tx.product.findMany({
    where: {
      businessId: input.businessId,
      id: { in: input.lines.map((l) => l.productId) },
      trackStock: true,
    },
    select: { id: true },
  });
  const ids = new Set(tracked.map((p) => p.id));
  for (const line of input.lines) {
    if (!ids.has(line.productId)) continue;
    // El stock en el filtro evita vender de más con dos ventas a la vez.
    const { count } = await tx.product.updateMany({
      where: { id: line.productId, stock: { gte: line.quantity } },
      data: { stock: { decrement: line.quantity } },
    });
    const product = await tx.product.findUniqueOrThrow({
      where: { id: line.productId },
      select: { stock: true },
    });
    if (count === 0) {
      throw new ConflictException(
        `No hay suficiente stock de ${line.productName}: quedan ${toQty(product.stock)}`,
      );
    }
    await tx.stockMovement.create({
      data: {
        businessId: input.businessId,
        productId: line.productId,
        type: StockMovementType.VENTA,
        quantity: -line.quantity,
        stockAfter: product.stock,
        saleId: input.saleId,
        createdById: input.actor.id,
        createdByName: input.actor.name,
      },
    });
  }
}

/**
 * Devuelve al stock lo que descontaron esas ventas (sus movimientos VENTA)
 * con un movimiento ANULACION. Las ventas sin control de stock no cambian.
 */
export async function restoreStockForSales(
  tx: Tx,
  input: { businessId: string; saleIds: string[]; actor: StockActor },
): Promise<void> {
  if (!input.saleIds.length) return;
  const taken = await tx.stockMovement.findMany({
    where: {
      businessId: input.businessId,
      saleId: { in: input.saleIds },
      type: StockMovementType.VENTA,
    },
    select: { productId: true, quantity: true, saleId: true },
  });
  for (const movement of taken) {
    const units = -toQty(movement.quantity);
    const product = await tx.product.update({
      where: { id: movement.productId },
      data: { stock: { increment: units } },
      select: { stock: true },
    });
    await tx.stockMovement.create({
      data: {
        businessId: input.businessId,
        productId: movement.productId,
        type: StockMovementType.ANULACION,
        quantity: units,
        stockAfter: product.stock,
        saleId: movement.saleId,
        createdById: input.actor.id,
        createdByName: input.actor.name,
      },
    });
  }
}

/**
 * Entrada de mercancía de un producto: suma al stock, recalcula el costo
 * promedio ponderado y deja el movimiento ENTRADA. La usan la entrada manual y
 * la recepción de órdenes de compra, para que ambas costeen igual.
 */
export async function applyStockEntry(
  tx: Tx,
  input: {
    businessId: string;
    productId: string;
    quantity: number;
    unitCost: number;
    supplierId?: string | null;
    purchaseOrderId?: string | null;
    note?: string | null;
    actor: StockActor;
  },
) {
  const current = await tx.product.findUniqueOrThrow({
    where: { id: input.productId },
    select: { stock: true, avgCost: true },
  });
  const currentStock = toQty(current.stock);
  const newStock = round3(currentStock + input.quantity);
  // Costo promedio ponderado: pondera el costo que ya había (si lo hay)
  // por las unidades que quedaban, con el costo y las unidades que entran.
  const priorCost = current.avgCost ? Number(current.avgCost) : 0;
  const newAvgCost =
    Math.round(
      ((currentStock * priorCost + input.quantity * input.unitCost) /
        newStock) *
        100,
    ) / 100;
  const updated = await tx.product.update({
    where: { id: input.productId },
    data: { stock: newStock, avgCost: newAvgCost, trackStock: true },
    select: { stock: true },
  });
  return tx.stockMovement.create({
    data: {
      businessId: input.businessId,
      productId: input.productId,
      type: StockMovementType.ENTRADA,
      quantity: input.quantity,
      stockAfter: updated.stock,
      unitCost: input.unitCost,
      supplierId: input.supplierId ?? undefined,
      purchaseOrderId: input.purchaseOrderId ?? undefined,
      note: input.note || null,
      createdById: input.actor.id,
      createdByName: input.actor.name,
    },
    include: {
      product: { select: { name: true } },
      supplier: { select: { name: true } },
    },
  });
}
