import { ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createPrismaMock,
  PrismaMock,
} from '../../test/support/prisma-mock.js';
import type { BusinessesService } from '../businesses/businesses.service.js';
import { Prisma } from '../generated/prisma/client.js';
import {
  StockAdjustmentReason,
  StockMovementType,
} from '../generated/prisma/enums.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { InventoryService } from './inventory.service.js';
import { restoreStockForSales, takeStockForSale } from './stock.js';

const actor = { id: 'owner-1', name: 'Esteban' };

describe('stock', () => {
  let prisma: PrismaMock;

  beforeEach(() => {
    prisma = createPrismaMock();
  });

  it('descuenta solo los productos con control de stock', async () => {
    prisma.product.findMany.mockResolvedValue([{ id: 'p-agua' }]);
    prisma.product.updateMany.mockResolvedValue({ count: 1 });
    prisma.product.findUniqueOrThrow.mockResolvedValue({ stock: 18 });

    await takeStockForSale(prisma as never, {
      businessId: 'biz-1',
      saleId: 'sale-1',
      lines: [
        { productId: 'p-agua', productName: 'Agua', quantity: 6 },
        { productId: 'p-petos', productName: 'Petos', quantity: 1 },
      ],
      actor,
    });

    expect(prisma.product.updateMany).toHaveBeenCalledTimes(1);
    expect(prisma.product.updateMany.mock.calls[0][0]).toEqual({
      where: { id: 'p-agua', stock: { gte: 6 } },
      data: { stock: { decrement: 6 } },
    });
    expect(prisma.stockMovement.create.mock.calls[0][0].data).toMatchObject({
      type: StockMovementType.VENTA,
      quantity: -6,
      stockAfter: 18,
      saleId: 'sale-1',
    });
  });

  it('no deja vender más de lo que hay', async () => {
    prisma.product.findMany.mockResolvedValue([{ id: 'p-agua' }]);
    prisma.product.updateMany.mockResolvedValue({ count: 0 });
    prisma.product.findUniqueOrThrow.mockResolvedValue({ stock: 2 });

    await expect(
      takeStockForSale(prisma as never, {
        businessId: 'biz-1',
        saleId: 'sale-1',
        lines: [{ productId: 'p-agua', productName: 'Agua', quantity: 6 }],
        actor,
      }),
    ).rejects.toThrow('No hay suficiente stock de Agua: quedan 2');
    expect(prisma.stockMovement.create).not.toHaveBeenCalled();
  });

  it('al anular devuelve exactamente lo que se descontó', async () => {
    prisma.stockMovement.findMany.mockResolvedValue([
      { productId: 'p-agua', quantity: -6, saleId: 'sale-1' },
    ]);
    prisma.product.update.mockResolvedValue({ stock: 24 });

    await restoreStockForSales(prisma as never, {
      businessId: 'biz-1',
      saleIds: ['sale-1'],
      actor,
    });

    expect(prisma.product.update.mock.calls[0][0].data).toEqual({
      stock: { increment: 6 },
    });
    expect(prisma.stockMovement.create.mock.calls[0][0].data).toMatchObject({
      type: StockMovementType.ANULACION,
      quantity: 6,
      stockAfter: 24,
    });
  });
});

describe('InventoryService', () => {
  let prisma: PrismaMock;
  let service: InventoryService;

  beforeEach(() => {
    prisma = createPrismaMock();
    prisma.user.findUnique.mockResolvedValue({ displayName: 'Esteban' });
    prisma.product.findFirst.mockResolvedValue({ id: 'p-agua' });
    prisma.stockMovement.create.mockImplementation(({ data }) => ({
      id: 'mv-1',
      createdAt: new Date(),
      unitCost: null,
      supplierId: null,
      saleId: null,
      note: null,
      ...data,
      product: { name: 'Agua' },
      supplier: null,
    }));
    service = new InventoryService(
      prisma as unknown as PrismaService,
      {
        requireSalesModule: vi.fn().mockResolvedValue('biz-1'),
      } as unknown as BusinessesService,
      { getOrThrow: () => '-05:00' } as unknown as ConfigService,
    );
  });

  it('resumen: stock bajo y agotados', async () => {
    const product = (id: string, stock: number, minStock: number | null) => ({
      id,
      name: id,
      category: 'AGUA',
      price: 2_500,
      trackStock: true,
      stock,
      minStock,
    });
    prisma.product.findMany.mockResolvedValue([
      product('a', 30, 10),
      product('b', 5, 10),
      product('c', 0, null),
      { ...product('d', 0, null), trackStock: false },
    ]);

    const result = await service.overview('owner-1');

    expect(result).toMatchObject({ tracked: 3, low: 1, out: 1 });
    expect(result.items.find((i) => i.id === 'b')?.lowStock).toBe(true);
    expect(result.items.find((i) => i.id === 'd')?.lowStock).toBe(false);
  });

  it('una entrada suma al stock, activa su control y fija el costo promedio', async () => {
    prisma.product.findUniqueOrThrow.mockResolvedValue({
      stock: 0,
      avgCost: null,
    });
    prisma.product.update.mockResolvedValue({ stock: 24 });

    const result = await service.addEntry('owner-1', {
      productId: 'p-agua',
      quantity: 24,
      unitCost: 1_200,
    });

    expect(prisma.product.update.mock.calls[0][0].data).toEqual({
      stock: 24,
      avgCost: 1_200,
      trackStock: true,
    });
    expect(result).toMatchObject({
      type: StockMovementType.ENTRADA,
      quantity: 24,
      stockAfter: 24,
      productName: 'Agua',
    });
  });

  it('una segunda entrada pondera el costo promedio con lo que ya había', async () => {
    // Ya había 10 unidades a 1000 de costo; entran 10 más a 1400.
    prisma.product.findUniqueOrThrow.mockResolvedValue({
      stock: 10,
      avgCost: 1_000,
    });
    prisma.product.update.mockResolvedValue({ stock: 20 });

    await service.addEntry('owner-1', {
      productId: 'p-agua',
      quantity: 10,
      unitCost: 1_400,
    });

    expect(prisma.product.update.mock.calls[0][0].data).toEqual({
      stock: 20,
      avgCost: 1_200, // (10*1000 + 10*1400) / 20
      trackStock: true,
    });
  });

  it('admite cantidades decimales (kg, litros) sin errores de coma flotante', async () => {
    // Hay 0,1 kg a 1000; entran 0,2 kg a 1000: 0,1 + 0,2 debe ser 0,3 exacto.
    prisma.product.findUniqueOrThrow.mockResolvedValue({
      stock: new Prisma.Decimal('0.1'),
      avgCost: new Prisma.Decimal('1000'),
    });
    prisma.product.update.mockResolvedValue({
      stock: new Prisma.Decimal('0.3'),
    });

    const result = await service.addEntry('owner-1', {
      productId: 'p-hielo',
      quantity: 0.2,
      unitCost: 1_000,
    });

    expect(prisma.product.update.mock.calls[0][0].data).toMatchObject({
      stock: 0.3,
      avgCost: 1_000,
    });
    expect(result.stockAfter).toBe(0.3);
  });

  it('el ajuste con decimales guarda la diferencia exacta', async () => {
    prisma.product.findUniqueOrThrow.mockResolvedValue({
      stock: new Prisma.Decimal('2.5'),
    });
    prisma.product.update.mockResolvedValue({});

    const result = await service.adjust('owner-1', {
      productId: 'p-hielo',
      stock: 1.25,
      reason: 'Conteo físico',
    });

    expect(result.quantity).toBe(-1.25);
    expect(result.stockAfter).toBe(1.25);
  });

  it('el ajuste deja el stock contado y guarda la diferencia', async () => {
    prisma.product.findUniqueOrThrow.mockResolvedValue({ stock: 20 });

    const result = await service.adjust('owner-1', {
      productId: 'p-agua',
      stock: 17,
      reason: 'Conteo físico',
    });

    expect(prisma.product.update.mock.calls[0][0].data).toEqual({
      stock: 17,
      trackStock: true,
    });
    expect(result).toMatchObject({ quantity: -3, stockAfter: 17 });
  });

  it('el ajuste guarda el motivo elegido y, sin motivo, queda como conteo', async () => {
    prisma.product.findUniqueOrThrow.mockResolvedValue({ stock: 20 });

    await service.adjust('owner-1', {
      productId: 'p-agua',
      stock: 18,
      reasonType: StockAdjustmentReason.ROTURA,
      reason: 'Se cayó la caja',
    });
    expect(
      prisma.stockMovement.create.mock.calls.at(-1)?.[0].data,
    ).toMatchObject({ reason: 'ROTURA', note: 'Se cayó la caja' });

    await service.adjust('owner-1', {
      productId: 'p-agua',
      stock: 15,
      reason: 'Conteo físico',
    });
    expect(
      prisma.stockMovement.create.mock.calls.at(-1)?.[0].data,
    ).toMatchObject({ reason: 'CONTEO' });
  });

  it('un ajuste sin cambio no se registra', async () => {
    prisma.product.findUniqueOrThrow.mockResolvedValue({ stock: 20 });
    await expect(
      service.adjust('owner-1', {
        productId: 'p-agua',
        stock: 20,
        reason: 'Conteo',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('variación: calcula stock inicial y final a partir de los movimientos del rango', async () => {
    prisma.product.findMany.mockResolvedValue([
      { id: 'p-agua', name: 'Agua', category: 'AGUA', stock: 50 },
    ]);
    prisma.stockMovement.groupBy
      .mockResolvedValueOnce([{ productId: 'p-agua', _sum: { quantity: 5 } }])
      .mockResolvedValueOnce([
        {
          productId: 'p-agua',
          type: StockMovementType.ENTRADA,
          _sum: { quantity: 24 },
        },
        {
          productId: 'p-agua',
          type: StockMovementType.VENTA,
          _sum: { quantity: -10 },
        },
      ]);

    const result = await service.variation('owner-1', {
      from: '2026-11-01',
      to: '2026-11-30',
    });

    expect(result.items).toEqual([
      {
        productId: 'p-agua',
        productName: 'Agua',
        category: 'AGUA',
        initialStock: 31,
        entries: 24,
        sales: 10,
        adjustments: 0,
        cancellations: 0,
        finalStock: 45,
      },
    ]);
  });

  it('valorización: suma costo y venta por producto, categoría y total', async () => {
    prisma.product.findMany.mockResolvedValue([
      {
        id: 'p-agua',
        name: 'Agua',
        category: 'AGUA',
        stock: 10,
        avgCost: 1_200,
        price: 2_500,
      },
      {
        id: 'p-gaseosa',
        name: 'Gaseosa',
        category: 'BEBIDA',
        stock: 5,
        avgCost: null,
        price: 3_000,
      },
    ]);

    const result = await service.valuation('owner-1');

    expect(result.totalCostValue).toBe(12_000);
    expect(result.totalSaleValue).toBe(40_000);
    const agua = result.categories.find((c) => c.category === 'AGUA');
    expect(agua).toMatchObject({ costValue: 12_000, saleValue: 25_000 });
    expect(agua?.items[0]).toMatchObject({
      avgCost: 1_200,
      costValue: 12_000,
      saleValue: 25_000,
    });
    const bebida = result.categories.find((c) => c.category === 'BEBIDA');
    expect(bebida).toMatchObject({ costValue: 0, saleValue: 15_000 });
    expect(bebida?.items[0]).toMatchObject({ avgCost: null, costValue: 0 });
  });
});
