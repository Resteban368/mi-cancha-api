import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  createPrismaMock,
  PrismaMock,
} from '../../../test/support/prisma-mock.js';
import type { BusinessesService } from '../../businesses/businesses.service.js';
import {
  StockAdjustmentReason,
  StockCountStatus,
  StockMovementType,
} from '../../generated/prisma/enums.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { StockCountService } from './stock-count.service.js';

const unit = { id: 'u1', code: 'UND', name: 'Unidad', abbreviation: 'und' };

describe('StockCountService', () => {
  let prisma: PrismaMock;
  let service: StockCountService;

  beforeEach(() => {
    prisma = createPrismaMock();
    prisma.user.findUnique.mockResolvedValue({ displayName: 'Esteban' });
    service = new StockCountService(
      prisma as unknown as PrismaService,
      {
        requireSalesModule: vi.fn().mockResolvedValue('biz-1'),
      } as unknown as BusinessesService,
    );
  });

  /** Lo que lee `detail` tras cada operación. */
  function mockDetail(
    status: StockCountStatus,
    items: {
      productId: string;
      expectedStock: number;
      countedStock: number | null;
      unitCost?: number | null;
    }[],
  ) {
    prisma.stockCount.findFirst.mockResolvedValue({
      id: 'c1',
      status,
      name: 'Diciembre',
      note: null,
      createdByName: 'Esteban',
      createdAt: new Date(),
      closedAt: null,
      closedByName: null,
      items: items.map((i) => ({
        unitCost: null,
        appliedDelta: null,
        ...i,
      })),
    });
    prisma.product.findMany.mockResolvedValue(
      items.map((i) => ({
        id: i.productId,
        name: i.productId,
        code: null,
        unit,
      })),
    );
  }

  describe('start', () => {
    it('congela el stock y el costo de los productos con control', async () => {
      prisma.stockCount.findFirst
        .mockResolvedValueOnce(null) // no hay uno abierto
        .mockResolvedValueOnce({
          id: 'c1',
          status: 'ABIERTO',
          name: null,
          note: null,
          createdByName: 'Esteban',
          createdAt: new Date(),
          closedAt: null,
          closedByName: null,
          items: [],
        });
      prisma.product.findMany
        .mockResolvedValueOnce([
          { id: 'p-agua', stock: 20, avgCost: 1_000 },
          { id: 'p-cola', stock: 5, avgCost: null },
        ])
        .mockResolvedValueOnce([]);
      prisma.stockCount.create.mockResolvedValue({ id: 'c1' });

      await service.start('owner-1', { name: 'Diciembre' });

      expect(prisma.product.findMany.mock.calls[0][0].where).toEqual({
        businessId: 'biz-1',
        trackStock: true,
        isActive: true,
      });
      const data = prisma.stockCount.create.mock.calls[0][0].data;
      expect(data).toMatchObject({ businessId: 'biz-1', name: 'Diciembre' });
      expect(data.items.create).toEqual([
        { productId: 'p-agua', expectedStock: 20, unitCost: 1_000 },
        { productId: 'p-cola', expectedStock: 5, unitCost: null },
      ]);
    });

    it('no abre otro si ya hay uno abierto', async () => {
      prisma.stockCount.findFirst.mockResolvedValue({ id: 'c0' });
      await expect(service.start('owner-1', {})).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(prisma.stockCount.create).not.toHaveBeenCalled();
    });

    it('no abre un conteo sin productos con control de stock', async () => {
      prisma.stockCount.findFirst.mockResolvedValue(null);
      prisma.product.findMany.mockResolvedValue([]);
      await expect(service.start('owner-1', {})).rejects.toBeInstanceOf(
        ConflictException,
      );
    });
  });

  describe('detail', () => {
    it('calcula diferencias, valores y el resumen', async () => {
      mockDetail(StockCountStatus.ABIERTO, [
        { productId: 'a', expectedStock: 10, countedStock: 8, unitCost: 1_000 },
        { productId: 'b', expectedStock: 4, countedStock: 5, unitCost: 2_000 },
        { productId: 'c', expectedStock: 3, countedStock: 3, unitCost: 500 },
        { productId: 'd', expectedStock: 7, countedStock: null },
      ]);

      const result = await service.detail('owner-1', 'c1');

      const byId = Object.fromEntries(
        result.items.map((i) => [i.productId, i]),
      );
      expect(byId.a).toMatchObject({ difference: -2, differenceValue: -2_000 });
      expect(byId.b).toMatchObject({ difference: 1, differenceValue: 2_000 });
      expect(byId.c).toMatchObject({ difference: 0, differenceValue: 0 });
      expect(byId.d).toMatchObject({ difference: null, differenceValue: null });
      expect(result.summary).toEqual({
        products: 4,
        counted: 3,
        pending: 1,
        withDifference: 2,
        shortageValue: 2_000,
        surplusValue: 2_000,
      });
    });

    it('404 si el conteo no es del negocio', async () => {
      prisma.stockCount.findFirst.mockResolvedValue(null);
      await expect(service.detail('owner-1', 'x')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('save', () => {
    it('guarda lo contado y deja sin contar los null', async () => {
      prisma.stockCount.findFirst.mockResolvedValue({
        id: 'c1',
        status: 'ABIERTO',
        items: [],
      });
      prisma.stockCountItem.count.mockResolvedValue(2);
      prisma.stockCountItem.updateMany.mockResolvedValue({ count: 1 });
      prisma.product.findMany.mockResolvedValue([]);

      await service.save('owner-1', 'c1', {
        items: [
          { productId: 'a', countedStock: 8.5 },
          { productId: 'b', countedStock: null },
        ],
      });

      const calls = prisma.stockCountItem.updateMany.mock.calls.map(
        (c) => c[0],
      );
      expect(calls).toEqual([
        {
          where: { countId: 'c1', productId: 'a' },
          data: { countedStock: 8.5 },
        },
        {
          where: { countId: 'c1', productId: 'b' },
          data: { countedStock: null },
        },
      ]);
    });

    it('rechaza productos que no están en el conteo', async () => {
      prisma.stockCount.findFirst.mockResolvedValue({ status: 'ABIERTO' });
      prisma.stockCountItem.count.mockResolvedValue(1);
      await expect(
        service.save('owner-1', 'c1', {
          items: [
            { productId: 'a', countedStock: 1 },
            { productId: 'zzz', countedStock: 1 },
          ],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.stockCountItem.updateMany).not.toHaveBeenCalled();
    });

    it('no deja guardar en un conteo cerrado', async () => {
      prisma.stockCount.findFirst.mockResolvedValue({ status: 'APROBADO' });
      await expect(
        service.save('owner-1', 'c1', {
          items: [{ productId: 'a', countedStock: 1 }],
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('approve', () => {
    beforeEach(() => {
      prisma.stockCount.updateMany.mockResolvedValue({ count: 1 });
      prisma.stockCount.findUniqueOrThrow.mockResolvedValue({
        name: 'Diciembre',
      });
      mockDetail(StockCountStatus.APROBADO, []);
    });

    it('aplica la diferencia sobre el stock actual, no el valor contado', async () => {
      // Teórico 10, contó 8 (faltan 2). Mientras tanto se vendieron 3: el stock
      // actual es 7 y debe quedar en 5, no en 8.
      prisma.stockCountItem.findMany.mockResolvedValue([
        { productId: 'a', expectedStock: 10, countedStock: 8, unitCost: 1_000 },
      ]);
      prisma.product.update.mockResolvedValueOnce({ stock: 5 });

      await service.approve('owner-1', 'c1', {});

      expect(prisma.product.update.mock.calls[0][0]).toMatchObject({
        where: { id: 'a' },
        data: { stock: { increment: -2 } },
      });
      expect(prisma.stockMovement.create.mock.calls[0][0].data).toMatchObject({
        businessId: 'biz-1',
        productId: 'a',
        type: StockMovementType.AJUSTE,
        reason: StockAdjustmentReason.CONTEO,
        quantity: -2,
        stockAfter: 5,
        countId: 'c1',
        note: 'Conteo físico: Diciembre',
      });
      expect(prisma.stockCountItem.updateMany).toHaveBeenCalledWith({
        where: { countId: 'c1', productId: 'a' },
        data: { appliedDelta: -2 },
      });
    });

    it('no toca los productos sin diferencia', async () => {
      prisma.stockCountItem.findMany.mockResolvedValue([
        { productId: 'a', expectedStock: 4, countedStock: 4 },
      ]);
      await service.approve('owner-1', 'c1', {});
      expect(prisma.product.update).not.toHaveBeenCalled();
      expect(prisma.stockMovement.create).not.toHaveBeenCalled();
    });

    it('el stock no baja de 0 si se vendió más durante el conteo', async () => {
      // Teórico 10, contó 0 (faltaban 10) pero ya se vendieron 10: el actual es 0.
      prisma.stockCountItem.findMany.mockResolvedValue([
        { productId: 'a', expectedStock: 10, countedStock: 0 },
      ]);
      prisma.product.update.mockResolvedValueOnce({ stock: -10 });

      await service.approve('owner-1', 'c1', {});

      expect(prisma.product.update.mock.calls[1][0]).toMatchObject({
        data: { stock: 0 },
      });
      // Nada que registrar: el stock ya estaba en 0.
      expect(prisma.stockMovement.create).not.toHaveBeenCalled();
    });

    it('usa el motivo elegido', async () => {
      prisma.stockCountItem.findMany.mockResolvedValue([
        { productId: 'a', expectedStock: 5, countedStock: 6 },
      ]);
      prisma.product.update.mockResolvedValueOnce({ stock: 6 });
      await service.approve('owner-1', 'c1', {
        reasonType: StockAdjustmentReason.OTRO,
      });
      expect(prisma.stockMovement.create.mock.calls[0][0].data).toMatchObject({
        reason: 'OTRO',
        quantity: 1,
      });
    });

    it('exige haber contado algo', async () => {
      prisma.stockCountItem.findMany.mockResolvedValue([]);
      await expect(service.approve('owner-1', 'c1', {})).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('409 si otro ya lo cerró', async () => {
      prisma.stockCount.updateMany.mockResolvedValue({ count: 0 });
      prisma.stockCount.findFirst.mockResolvedValue({ status: 'APROBADO' });
      await expect(service.approve('owner-1', 'c1', {})).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(prisma.stockMovement.create).not.toHaveBeenCalled();
    });
  });

  describe('cancel', () => {
    it('cancela sin tocar el stock', async () => {
      prisma.stockCount.updateMany.mockResolvedValue({ count: 1 });
      mockDetail(StockCountStatus.CANCELADO, []);
      await service.cancel('owner-1', 'c1');
      expect(prisma.stockCount.updateMany.mock.calls[0][0]).toMatchObject({
        where: { id: 'c1', businessId: 'biz-1', status: 'ABIERTO' },
        data: { status: 'CANCELADO' },
      });
      expect(prisma.product.update).not.toHaveBeenCalled();
    });

    it('404 si no existe', async () => {
      prisma.stockCount.updateMany.mockResolvedValue({ count: 0 });
      prisma.stockCount.findFirst.mockResolvedValue(null);
      await expect(service.cancel('owner-1', 'x')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });
});
