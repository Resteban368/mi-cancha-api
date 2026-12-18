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
  PurchaseOrderStatus,
  StockMovementType,
} from '../../generated/prisma/enums.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { PurchaseOrderService } from './purchase-order.service.js';

const unit = { id: 'u1', code: 'UND', name: 'Unidad', abbreviation: 'und' };

type Line = {
  productId: string;
  quantity: number;
  unitCost: number;
  receivedQuantity?: number;
};

describe('PurchaseOrderService', () => {
  let prisma: PrismaMock;
  let service: PurchaseOrderService;

  beforeEach(() => {
    prisma = createPrismaMock();
    prisma.user.findUnique.mockResolvedValue({ displayName: 'Esteban' });
    service = new PurchaseOrderService(
      prisma as unknown as PrismaService,
      {
        requireSalesModule: vi.fn().mockResolvedValue('biz-1'),
      } as unknown as BusinessesService,
    );
  });

  function order(
    status: PurchaseOrderStatus,
    items: Line[],
    extra: Record<string, unknown> = {},
  ) {
    return {
      id: 'o1',
      number: 7,
      status,
      supplierId: 'sup-1',
      supplierName: 'Distribuidora',
      note: null,
      expectedAt: null,
      createdByName: 'Esteban',
      createdAt: new Date(),
      closedAt: null,
      items: items.map((i) => ({ receivedQuantity: 0, ...i })),
      ...extra,
    };
  }

  /** Lo que lee `detail` al final de cada operación. */
  function mockDetail(o: ReturnType<typeof order>) {
    prisma.purchaseOrder.findFirst.mockResolvedValue(o);
    prisma.product.findMany.mockResolvedValue(
      o.items.map((i) => ({
        id: i.productId,
        name: i.productId,
        code: null,
        unit,
      })),
    );
  }

  describe('create', () => {
    it('numera la orden con el siguiente consecutivo del negocio', async () => {
      prisma.supplier.findFirst.mockResolvedValue({
        id: 'sup-1',
        name: 'Distribuidora',
      });
      prisma.product.count.mockResolvedValue(2);
      prisma.purchaseOrder.aggregate.mockResolvedValue({ _max: { number: 6 } });
      prisma.purchaseOrder.create.mockResolvedValue({ id: 'o1' });
      mockDetail(order('PENDIENTE', []));

      await service.create('owner-1', {
        supplierId: 'sup-1',
        expectedAt: '2026-12-24',
        items: [
          { productId: 'a', quantity: 24, unitCost: 3_200 },
          { productId: 'b', quantity: 12, unitCost: 1_000 },
        ],
      });

      const data = prisma.purchaseOrder.create.mock.calls[0][0].data;
      expect(data).toMatchObject({
        businessId: 'biz-1',
        number: 7,
        supplierId: 'sup-1',
        supplierName: 'Distribuidora',
      });
      expect(data.items.create).toHaveLength(2);
    });

    it('la primera orden del negocio es la #1', async () => {
      prisma.product.count.mockResolvedValue(1);
      prisma.purchaseOrder.aggregate.mockResolvedValue({
        _max: { number: null },
      });
      prisma.purchaseOrder.create.mockResolvedValue({ id: 'o1' });
      mockDetail(order('PENDIENTE', []));
      await service.create('owner-1', {
        items: [{ productId: 'a', quantity: 1, unitCost: 1 }],
      });
      expect(prisma.purchaseOrder.create.mock.calls[0][0].data.number).toBe(1);
    });

    it('rechaza un producto repetido', async () => {
      await expect(
        service.create('owner-1', {
          items: [
            { productId: 'a', quantity: 1, unitCost: 1 },
            { productId: 'a', quantity: 2, unitCost: 1 },
          ],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rechaza productos de otro negocio', async () => {
      prisma.product.count.mockResolvedValue(1);
      await expect(
        service.create('owner-1', {
          items: [
            { productId: 'a', quantity: 1, unitCost: 1 },
            { productId: 'ajeno', quantity: 1, unitCost: 1 },
          ],
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.purchaseOrder.create).not.toHaveBeenCalled();
    });

    it('rechaza un proveedor que no es del negocio', async () => {
      prisma.supplier.findFirst.mockResolvedValue(null);
      prisma.product.count.mockResolvedValue(1);
      await expect(
        service.create('owner-1', {
          supplierId: 'x',
          items: [{ productId: 'a', quantity: 1, unitCost: 1 }],
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('update', () => {
    it('reemplaza las líneas de una orden pendiente', async () => {
      prisma.product.count.mockResolvedValue(1);
      prisma.purchaseOrder.updateMany.mockResolvedValue({ count: 1 });
      mockDetail(order('PENDIENTE', []));
      await service.update('owner-1', 'o1', {
        items: [{ productId: 'a', quantity: 5, unitCost: 100 }],
      });
      expect(prisma.purchaseOrder.updateMany.mock.calls[0][0].where).toEqual({
        id: 'o1',
        businessId: 'biz-1',
        status: 'PENDIENTE',
      });
      expect(prisma.purchaseOrderItem.deleteMany).toHaveBeenCalledWith({
        where: { orderId: 'o1' },
      });
      expect(prisma.purchaseOrderItem.createMany).toHaveBeenCalled();
    });

    it('no edita una orden que ya recibió algo', async () => {
      prisma.product.count.mockResolvedValue(1);
      prisma.purchaseOrder.updateMany.mockResolvedValue({ count: 0 });
      prisma.purchaseOrder.findFirst.mockResolvedValue({ status: 'PARCIAL' });
      await expect(
        service.update('owner-1', 'o1', {
          items: [{ productId: 'a', quantity: 5, unitCost: 100 }],
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.purchaseOrderItem.deleteMany).not.toHaveBeenCalled();
    });
  });

  describe('detail', () => {
    it('calcula pendiente, totales y valor recibido', async () => {
      mockDetail(
        order('PARCIAL', [
          {
            productId: 'a',
            quantity: 10,
            unitCost: 1_000,
            receivedQuantity: 4,
          },
          { productId: 'b', quantity: 2.5, unitCost: 2_000 },
        ]),
      );
      const result = await service.detail('owner-1', 'o1');
      expect(result.items).toMatchObject([
        { productId: 'a', pendingQuantity: 6, lineTotal: 10_000 },
        { productId: 'b', pendingQuantity: 2.5, lineTotal: 5_000 },
      ]);
      expect(result.summary).toEqual({
        lines: 2,
        orderedUnits: 12.5,
        receivedUnits: 4,
        total: 15_000,
        receivedValue: 4_000,
      });
    });

    it('404 si la orden no es del negocio', async () => {
      prisma.purchaseOrder.findFirst.mockResolvedValue(null);
      await expect(service.detail('owner-1', 'x')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('receive', () => {
    function mockReceive(
      items: Line[],
      status: PurchaseOrderStatus = PurchaseOrderStatus.PENDIENTE,
    ) {
      const o = order(status, items);
      prisma.purchaseOrder.findFirst.mockResolvedValue(o);
      prisma.product.findUniqueOrThrow.mockResolvedValue({
        stock: 10,
        avgCost: 1_000,
      });
      prisma.product.update.mockResolvedValue({ stock: 20 });
      prisma.stockMovement.create.mockResolvedValue({});
      prisma.purchaseOrderItem.findMany.mockResolvedValue(
        items.map((i) => ({ ...i, receivedQuantity: i.quantity })),
      );
      prisma.product.findMany.mockResolvedValue(
        items.map((i) => ({
          id: i.productId,
          name: i.productId,
          code: null,
          unit,
        })),
      );
    }

    it('una recepción parcial entra como ENTRADA ligada a la orden y deja PARCIAL', async () => {
      mockReceive([
        { productId: 'a', quantity: 10, unitCost: 2_000 },
        { productId: 'b', quantity: 5, unitCost: 500 },
      ]);
      prisma.purchaseOrderItem.findMany.mockResolvedValue([
        { productId: 'a', quantity: 10, unitCost: 2_000, receivedQuantity: 10 },
        { productId: 'b', quantity: 5, unitCost: 500, receivedQuantity: 0 },
      ]);

      await service.receive('owner-1', 'o1', {
        items: [{ productId: 'a', quantity: 10 }],
        note: 'Factura 123',
      });

      expect(prisma.stockMovement.create.mock.calls[0][0].data).toMatchObject({
        type: StockMovementType.ENTRADA,
        productId: 'a',
        quantity: 10,
        unitCost: 2_000,
        supplierId: 'sup-1',
        purchaseOrderId: 'o1',
        note: 'Orden #7: Factura 123',
      });
      // Costo promedio: (10 × 1000 + 10 × 2000) / 20 = 1500
      expect(prisma.product.update.mock.calls[0][0].data).toMatchObject({
        stock: 20,
        avgCost: 1_500,
      });
      expect(prisma.purchaseOrderItem.updateMany).toHaveBeenCalledWith({
        where: { orderId: 'o1', productId: 'a' },
        data: { receivedQuantity: { increment: 10 } },
      });
      expect(prisma.purchaseOrder.update.mock.calls[0][0].data).toEqual({
        status: 'PARCIAL',
      });
    });

    it('al llegar todo queda RECIBIDA y cerrada', async () => {
      mockReceive([{ productId: 'a', quantity: 10, unitCost: 2_000 }]);
      await service.receive('owner-1', 'o1', {
        items: [{ productId: 'a', quantity: 10 }],
      });
      expect(prisma.purchaseOrder.update.mock.calls[0][0].data).toMatchObject({
        status: 'RECIBIDA',
        closedByName: 'Esteban',
      });
    });

    it('usa el costo real si cambió respecto al pactado', async () => {
      mockReceive([{ productId: 'a', quantity: 10, unitCost: 2_000 }]);
      await service.receive('owner-1', 'o1', {
        items: [{ productId: 'a', quantity: 10, unitCost: 2_400 }],
      });
      expect(prisma.stockMovement.create.mock.calls[0][0].data.unitCost).toBe(
        2_400,
      );
    });

    it('junta las líneas repetidas de un mismo producto', async () => {
      mockReceive([{ productId: 'a', quantity: 10, unitCost: 2_000 }]);
      await service.receive('owner-1', 'o1', {
        items: [
          { productId: 'a', quantity: 4 },
          { productId: 'a', quantity: 6 },
        ],
      });
      expect(prisma.stockMovement.create).toHaveBeenCalledTimes(1);
      expect(prisma.stockMovement.create.mock.calls[0][0].data.quantity).toBe(
        10,
      );
    });

    it('no deja recibir más de lo pendiente', async () => {
      mockReceive([
        { productId: 'a', quantity: 10, unitCost: 2_000, receivedQuantity: 8 },
      ]);
      prisma.product.findUnique.mockResolvedValue({ name: 'Agua' });
      await expect(
        service.receive('owner-1', 'o1', {
          items: [{ productId: 'a', quantity: 3 }],
        }),
      ).rejects.toThrow('De Agua solo quedan 2 por recibir');
      expect(prisma.stockMovement.create).not.toHaveBeenCalled();
    });

    it('rechaza productos que no están en la orden', async () => {
      mockReceive([{ productId: 'a', quantity: 10, unitCost: 2_000 }]);
      await expect(
        service.receive('owner-1', 'o1', {
          items: [{ productId: 'zzz', quantity: 1 }],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it.each([
      [PurchaseOrderStatus.RECIBIDA, 'La orden ya se recibió completa'],
      [PurchaseOrderStatus.CANCELADA, 'La orden está cancelada'],
    ])('no recibe en una orden %s', async (status, message) => {
      mockReceive([{ productId: 'a', quantity: 10, unitCost: 1 }], status);
      await expect(
        service.receive('owner-1', 'o1', {
          items: [{ productId: 'a', quantity: 1 }],
        }),
      ).rejects.toThrow(message);
      expect(prisma.stockMovement.create).not.toHaveBeenCalled();
    });
  });

  describe('cancel', () => {
    it('cancela una orden abierta sin tocar el stock', async () => {
      prisma.purchaseOrder.updateMany.mockResolvedValue({ count: 1 });
      mockDetail(order('CANCELADA', []));
      await service.cancel('owner-1', 'o1');
      expect(prisma.purchaseOrder.updateMany.mock.calls[0][0]).toMatchObject({
        where: {
          id: 'o1',
          businessId: 'biz-1',
          status: { in: ['PENDIENTE', 'PARCIAL'] },
        },
        data: { status: 'CANCELADA' },
      });
      expect(prisma.product.update).not.toHaveBeenCalled();
    });

    it('409 si ya estaba cerrada', async () => {
      prisma.purchaseOrder.updateMany.mockResolvedValue({ count: 0 });
      prisma.purchaseOrder.findFirst.mockResolvedValue({ status: 'RECIBIDA' });
      await expect(service.cancel('owner-1', 'o1')).rejects.toBeInstanceOf(
        ConflictException,
      );
    });
  });

  describe('suggestions', () => {
    const product = (id: string, stock: number, minStock: number) => ({
      id,
      name: id,
      code: null,
      stock,
      minStock,
      avgCost: 1_500,
      unit,
    });

    it('sugiere llegar al doble del mínimo y descuenta lo ya pedido', async () => {
      prisma.product.findMany.mockResolvedValue([
        product('agua', 2, 10), // sugiere 18
        product('cola', 3, 10), // 17 − 5 ya pedidos = 12
        product('hielo', 4, 2), // sobre el mínimo: no se sugiere
        product('jugo', 1, 4), // 7 − 7 ya pedidos = 0: no se sugiere
      ]);
      prisma.purchaseOrderItem.findMany.mockResolvedValue([
        { productId: 'cola', quantity: 8, receivedQuantity: 3 },
        { productId: 'jugo', quantity: 7, receivedQuantity: 0 },
      ]);
      prisma.stockMovement.findMany.mockResolvedValue([
        {
          productId: 'agua',
          supplierId: 'sup-1',
          supplier: { name: 'Dist. B' },
        },
        { productId: 'agua', supplierId: 'sup-0', supplier: { name: 'Vieja' } },
      ]);

      const result = await service.suggestions('owner-1');

      expect(result.map((s) => [s.productId, s.suggestedQuantity])).toEqual([
        ['agua', 18],
        ['cola', 12],
      ]);
      expect(result[0]).toMatchObject({
        supplierId: 'sup-1',
        supplierName: 'Dist. B',
        unitCost: 1_500,
      });
      expect(result[1]).toMatchObject({ onOrder: 5, supplierId: null });
    });

    it('sin productos bajo el mínimo no consulta nada más', async () => {
      prisma.product.findMany.mockResolvedValue([product('hielo', 9, 2)]);
      expect(await service.suggestions('owner-1')).toEqual([]);
      expect(prisma.purchaseOrderItem.findMany).not.toHaveBeenCalled();
    });
  });
});
