import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import {
  createPrismaMock,
  PrismaMock,
} from '../../test/support/prisma-mock.js';
import { BusinessesService } from '../businesses/businesses.service.js';
import { CashLimitService } from '../cash-limit/cash-limit.service.js';
import { CashRegistersService } from '../cash-registers/cash-registers.service.js';
import { CatalogsService } from '../catalogs/catalogs.service.js';
import {
  PaymentConcept,
  PaymentStatus,
  ProductCategory,
  ReservationStatus,
  SaleStatus,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SalesService, toSaleDto } from './sales.service.js';

const cash = {
  id: 'm-cash',
  code: 'EFECTIVO',
  name: 'Efectivo',
  requiresReference: false,
};
const water = { id: 'p-water', name: 'Agua', price: 2_500, isActive: true };
const drink = {
  id: 'p-drink',
  name: 'Gatorade',
  price: 5_000,
  isActive: true,
};

function storedSale(overrides: Record<string, unknown> = {}) {
  return {
    id: 'sale-1',
    businessId: 'biz-1',
    reservationId: null,
    customerName: null,
    total: 0,
    note: null,
    status: SaleStatus.ACTIVE,
    voidReason: null,
    voidedAt: null,
    createdById: 'owner-1',
    createdAt: new Date(),
    items: [],
    payments: [],
    reservation: null,
    ...overrides,
  };
}

describe('SalesService', () => {
  let service: SalesService;
  let prisma: PrismaMock;

  /** Catálogo del negocio; ninguno controla stock salvo que lo diga. */
  function catalog(products: Record<string, unknown>[]) {
    prisma.product.findMany.mockImplementation(
      async ({ where }: { where?: { trackStock?: boolean } }) =>
        where?.trackStock ? products.filter((p) => p.trackStock) : products,
    );
  }
  const catalogs = {
    resolvePaymentMethod: vi.fn(),
    resolvePresentationUnitId: vi.fn(),
  };
  const cashRegisters = { resolveActiveRegisterId: vi.fn() };
  const cashLimit = {
    assertCanCollect: vi.fn(),
    afterCollect: vi.fn(),
  };

  beforeEach(async () => {
    prisma = createPrismaMock();
    catalogs.resolvePaymentMethod.mockReset().mockResolvedValue(cash);
    catalogs.resolvePresentationUnitId.mockReset().mockResolvedValue('u-und');
    cashRegisters.resolveActiveRegisterId.mockReset().mockResolvedValue(null);
    cashLimit.assertCanCollect.mockReset().mockResolvedValue(null);
    cashLimit.afterCollect.mockReset().mockResolvedValue(undefined);
    catalog([water, drink]);
    // Caja abierta, salvo que el test diga otra cosa.
    prisma.cashSession.count.mockResolvedValue(1);
    prisma.cashRegisterSession.count.mockResolvedValue(0);
    prisma.sale.create.mockResolvedValue({ id: 'sale-1' });
    prisma.sale.findUniqueOrThrow.mockImplementation(() => storedSale());
    const moduleRef = await Test.createTestingModule({
      providers: [
        SalesService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: BusinessesService,
          useValue: { requireSalesModule: vi.fn().mockResolvedValue('biz-1') },
        },
        { provide: CatalogsService, useValue: catalogs },
        { provide: CashRegistersService, useValue: cashRegisters },
        { provide: CashLimitService, useValue: cashLimit },
        {
          provide: ConfigService,
          useValue: { getOrThrow: () => '-05:00' },
        },
      ],
    }).compile();
    service = moduleRef.get(SalesService);
  });

  describe('createSale', () => {
    it('con la caja cerrada no deja vender', async () => {
      prisma.cashSession.count.mockResolvedValue(0);
      const error = await service
        .createSale(
          'owner-1',
          {
            items: [{ productId: 'p-water', quantity: 1 }],
            payment: { method: 'EFECTIVO' },
          },
          'owner-1',
        )
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'CASH_CLOSED',
      });
      expect(prisma.cashSession.count.mock.calls[0][0]).toEqual({
        where: { businessId: 'biz-1', closedAt: null },
      });
      expect(prisma.sale.create).not.toHaveBeenCalled();
    });

    it('con la caja clásica cerrada pero una caja de cajero abierta, sí deja vender', async () => {
      catalog([water]);
      prisma.cashSession.count.mockResolvedValue(0);
      prisma.cashRegisterSession.count.mockResolvedValue(1);

      const sale = await service.createSale(
        'owner-1',
        {
          items: [{ productId: 'p-water', quantity: 1 }],
          payment: { method: 'EFECTIVO' },
        },
        'owner-1',
      );

      expect(sale).toBeTruthy();
      expect(prisma.sale.create).toHaveBeenCalled();
    });

    it('carga el consumo a la reserva y suma al saldo, sin pago propio', async () => {
      prisma.reservation.findFirst.mockResolvedValue({
        id: 'res-1',
        status: ReservationStatus.CONFIRMED,
        customerName: 'Juan',
      });

      await service.createSale(
        'owner-1',
        {
          reservationId: 'res-1',
          items: [
            { productId: drink.id, quantity: 12 },
            { productId: water.id, quantity: 6 },
          ],
        },
        'owner-1',
      );

      const { data } = prisma.sale.create.mock.calls[0][0];
      expect(data.total).toBe(75_000);
      expect(data.customerName).toBe('Juan');
      expect(data.items.create).toHaveLength(2);
      expect(prisma.reservation.update).toHaveBeenCalledWith({
        where: { id: 'res-1' },
        data: { consumptionsTotal: { increment: 75_000 } },
      });
      expect(prisma.payment.create).not.toHaveBeenCalled();
    });

    it('junta el mismo producto en una sola línea', async () => {
      catalog([water]);

      await service.createSale(
        'owner-1',
        {
          items: [
            { productId: water.id, quantity: 2 },
            { productId: water.id, quantity: 3 },
          ],
          payment: { method: 'EFECTIVO' },
        },
        'owner-1',
      );

      const { data } = prisma.sale.create.mock.calls[0][0];
      expect(data.items.create).toEqual([
        expect.objectContaining({ quantity: 5, subtotal: 12_500 }),
      ]);
    });

    it('una venta suelta se paga en el momento con concepto VENTA', async () => {
      catalog([water]);

      await service.createSale(
        'owner-1',
        {
          items: [{ productId: water.id, quantity: 2 }],
          payment: { method: 'EFECTIVO', reference: 'ignorada' },
        },
        'owner-1',
      );

      const { data } = prisma.payment.create.mock.calls[0][0];
      expect(data).toMatchObject({
        saleId: 'sale-1',
        amount: 5_000,
        concept: PaymentConcept.VENTA,
        status: PaymentStatus.APPROVED,
        customerName: 'Venta de mostrador',
        reference: null,
      });
      expect(prisma.reservation.update).not.toHaveBeenCalled();
    });

    describe('pago dividido', () => {
      const transfer = {
        id: 'm-nequi',
        code: 'NEQUI',
        name: 'Nequi',
        requiresReference: true,
      };

      beforeEach(() => {
        catalogs.resolvePaymentMethod.mockImplementation((code: string) =>
          Promise.resolve(code === 'NEQUI' ? transfer : cash),
        );
      });

      it('crea un pago por método que suman el total de la venta', async () => {
        catalog([water]);

        await service.createSale(
          'owner-1',
          {
            items: [{ productId: water.id, quantity: 2 }],
            payments: [
              { method: 'EFECTIVO', amount: 3_000 },
              { method: 'NEQUI', amount: 2_000, reference: ' N-1 ' },
            ],
          },
          'owner-1',
        );

        const created = prisma.payment.create.mock.calls.map((c) => c[0].data);
        expect(created).toEqual([
          expect.objectContaining({
            saleId: 'sale-1',
            amount: 3_000,
            concept: PaymentConcept.VENTA,
            reference: null,
          }),
          expect.objectContaining({
            saleId: 'sale-1',
            amount: 2_000,
            reference: 'N-1',
          }),
        ]);
        expect(cashLimit.afterCollect).toHaveBeenCalledTimes(1);
      });

      it('si las partes no suman el total, no vende ni cobra', async () => {
        catalog([water]);

        await expect(
          service.createSale(
            'owner-1',
            {
              items: [{ productId: water.id, quantity: 2 }],
              payments: [
                { method: 'EFECTIVO', amount: 3_000 },
                { method: 'NEQUI', amount: 1_000 },
              ],
            },
            'owner-1',
          ),
        ).rejects.toThrow(/suman 4000 y el total es 5000/);
        expect(prisma.sale.create).not.toHaveBeenCalled();
        expect(prisma.payment.create).not.toHaveBeenCalled();
      });

      it('absorbe el redondeo a pesos que hace la app con cantidades decimales', async () => {
        catalog([{ ...water, price: 3_333 }]);

        await service.createSale(
          'owner-1',
          {
            items: [{ productId: water.id, quantity: 0.5 }],
            // 3.333 × 0,5 = 1.666,5 en la API; la app lo redondea a 1.667.
            payments: [
              { method: 'EFECTIVO', amount: 1_000 },
              { method: 'NEQUI', amount: 667 },
            ],
          },
          'owner-1',
        );

        const amounts = prisma.payment.create.mock.calls.map(
          (c) => c[0].data.amount,
        );
        expect(amounts).toEqual([1_000, 666.5]);
      });

      it('no acepta el mismo método dos veces ni payment junto con payments', async () => {
        catalog([water]);
        const items = [{ productId: water.id, quantity: 2 }];

        await expect(
          service.createSale(
            'owner-1',
            {
              items,
              payments: [
                { method: 'EFECTIVO', amount: 3_000 },
                { method: 'EFECTIVO', amount: 2_000 },
              ],
            },
            'owner-1',
          ),
        ).rejects.toThrow(/una sola vez/);
        await expect(
          service.createSale(
            'owner-1',
            {
              items,
              payment: { method: 'EFECTIVO' },
              payments: [{ method: 'NEQUI', amount: 5_000 }],
            },
            'owner-1',
          ),
        ).rejects.toThrow(/no los dos/);
      });

      it('en el consumo de una reserva también se puede cobrar dividido', async () => {
        catalog([water]);
        prisma.reservation.findFirst.mockResolvedValue({
          id: 'res-1',
          status: 'CONFIRMED',
          customerName: 'Pepe',
        });

        await service.createSale(
          'owner-1',
          {
            reservationId: 'res-1',
            items: [{ productId: water.id, quantity: 2 }],
            payments: [
              { method: 'EFECTIVO', amount: 1_000 },
              { method: 'NEQUI', amount: 4_000 },
            ],
          },
          'owner-1',
        );

        const created = prisma.payment.create.mock.calls.map((c) => c[0].data);
        expect(created).toHaveLength(2);
        expect(created[0]).toMatchObject({
          reservationId: 'res-1',
          customerName: 'Pepe',
        });
      });

      it('con la caja en el tope rechaza si una parte es en efectivo', async () => {
        catalog([water]);
        cashLimit.assertCanCollect.mockRejectedValue(
          new ConflictException('La caja llegó al tope'),
        );
        await expect(
          service.createSale(
            'owner-1',
            {
              items: [{ productId: water.id, quantity: 2 }],
              payments: [
                { method: 'EFECTIVO', amount: 3_000 },
                { method: 'NEQUI', amount: 2_000 },
              ],
            },
            'owner-1',
          ),
        ).rejects.toThrow(ConflictException);
        expect(prisma.payment.create).not.toHaveBeenCalled();
      });
    });

    it('con la caja en el tope rechaza la venta en efectivo sin tocar el stock', async () => {
      catalog([water]);
      cashLimit.assertCanCollect.mockRejectedValue(
        new ConflictException('La caja llegó al tope'),
      );

      await expect(
        service.createSale(
          'owner-1',
          {
            items: [{ productId: water.id, quantity: 2 }],
            payment: { method: 'EFECTIVO' },
          },
          'owner-1',
        ),
      ).rejects.toThrow(ConflictException);

      expect(cashLimit.assertCanCollect).toHaveBeenCalledWith(
        'biz-1',
        null,
        'EFECTIVO',
      );
      expect(prisma.sale.create).not.toHaveBeenCalled();
      expect(prisma.payment.create).not.toHaveBeenCalled();
    });

    it('un consumo sin cobrar no mira el tope', async () => {
      prisma.reservation.findFirst.mockResolvedValue({
        id: 'res-1',
        status: ReservationStatus.CONFIRMED,
        customerName: 'Juan',
      });
      catalog([water]);
      await service.createSale(
        'owner-1',
        {
          reservationId: 'res-1',
          items: [{ productId: water.id, quantity: 1 }],
        },
        'owner-1',
      );
      expect(cashLimit.assertCanCollect).not.toHaveBeenCalled();
    });

    it('consumo cobrado ya: el pago queda en la reserva', async () => {
      prisma.reservation.findFirst.mockResolvedValue({
        id: 'res-1',
        status: ReservationStatus.CONFIRMED,
        customerName: 'Juan',
      });
      catalog([water]);

      await service.createSale(
        'owner-1',
        {
          reservationId: 'res-1',
          items: [{ productId: water.id, quantity: 2 }],
          payment: { method: 'EFECTIVO' },
        },
        'owner-1',
      );

      expect(prisma.reservation.update).toHaveBeenCalledWith({
        where: { id: 'res-1' },
        data: { consumptionsTotal: { increment: 5_000 } },
      });
      expect(prisma.payment.create.mock.calls[0][0].data).toMatchObject({
        reservationId: 'res-1',
        saleId: 'sale-1',
        amount: 5_000,
        concept: PaymentConcept.VENTA,
        customerName: 'Juan',
      });
    });

    it('pide el método de pago en una venta suelta', async () => {
      await expect(
        service.createSale(
          'owner-1',
          { items: [{ productId: water.id, quantity: 1 }] },
          'owner-1',
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rechaza productos desactivados o de otro negocio', async () => {
      catalog([water]);

      await expect(
        service.createSale(
          'owner-1',
          {
            items: [
              { productId: water.id, quantity: 1 },
              { productId: 'otro', quantity: 1 },
            ],
            payment: { method: 'EFECTIVO' },
          },
          'owner-1',
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.sale.create).not.toHaveBeenCalled();
    });

    it('no carga consumos a una reserva cancelada', async () => {
      catalog([water]);
      prisma.reservation.findFirst.mockResolvedValue({
        id: 'res-1',
        status: ReservationStatus.CANCELLED,
        customerName: 'Juan',
      });

      await expect(
        service.createSale(
          'owner-1',
          {
            reservationId: 'res-1',
            items: [{ productId: water.id, quantity: 1 }],
          },
          'owner-1',
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.sale.create).not.toHaveBeenCalled();
    });
  });

  describe('voidSale', () => {
    it('descuenta el consumo del saldo de la reserva', async () => {
      prisma.sale.updateMany.mockResolvedValue({ count: 1 });
      prisma.sale.findFirst.mockResolvedValue(
        storedSale({
          reservationId: 'res-1',
          total: 75_000,
          status: SaleStatus.VOIDED,
        }),
      );

      const result = await service.voidSale('owner-1', 'sale-1', {
        reason: 'Error',
      });

      expect(prisma.reservation.update).toHaveBeenCalledWith({
        where: { id: 'res-1' },
        data: { consumptionsTotal: { decrement: 75_000 } },
      });
      expect(result.status).toBe(SaleStatus.VOIDED);
    });

    it('devuelve el pago de una venta suelta', async () => {
      prisma.sale.updateMany.mockResolvedValue({ count: 1 });
      prisma.sale.findFirst.mockResolvedValue(storedSale({ total: 5_000 }));

      await service.voidSale('owner-1', 'sale-1', { reason: 'Error' });

      expect(prisma.payment.updateMany).toHaveBeenCalledWith({
        where: { saleId: 'sale-1', status: PaymentStatus.APPROVED },
        data: { status: PaymentStatus.REFUNDED },
      });
      expect(prisma.reservation.update).not.toHaveBeenCalled();
    });

    it('no anula dos veces', async () => {
      prisma.sale.updateMany.mockResolvedValue({ count: 0 });
      prisma.sale.findFirst.mockResolvedValue(
        storedSale({ status: SaleStatus.VOIDED }),
      );

      await expect(
        service.voidSale('owner-1', 'sale-1', { reason: 'Error' }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.reservation.update).not.toHaveBeenCalled();
    });

    it('404 si la venta no es del negocio', async () => {
      prisma.sale.updateMany.mockResolvedValue({ count: 0 });
      prisma.sale.findFirst.mockResolvedValue(null);

      await expect(
        service.voidSale('owner-1', 'sale-x', { reason: 'Error' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('productos', () => {
    const stored = (id: string, name: string) => ({
      id,
      name,
      category: ProductCategory.OTRO,
      price: 1_000,
      isActive: true,
    });

    it('popular: más vendidos primero y, a igual venta, por nombre', async () => {
      catalog([
        stored('p-a', 'Agua'),
        stored('p-b', 'Balón'),
        stored('p-g', 'Gatorade'),
      ]);
      prisma.saleItem.groupBy.mockResolvedValue([
        { productId: 'p-g', _sum: { quantity: 24 } },
        { productId: 'p-b', _sum: { quantity: 2 } },
      ]);

      const result = await service.listProducts('owner-1', {
        sort: 'popular',
      });

      expect(result.map((p) => [p.name, p.sold])).toEqual([
        ['Gatorade', 24],
        ['Balón', 2],
        ['Agua', 0],
      ]);
      const { where } = prisma.saleItem.groupBy.mock.calls[0][0];
      expect(where.sale.status).toBe(SaleStatus.ACTIVE);
    });

    const unit = {
      id: 'u-und',
      code: 'UNIDAD',
      name: 'Unidad',
      abbreviation: 'und',
    };
    /** create devuelve lo que se guardó, con la unidad que viaja en el include. */
    function echoCreate() {
      prisma.product.create.mockImplementation(({ data }) => ({
        id: 'p-1',
        isActive: true,
        stock: 0,
        minStock: null,
        unit,
        ...data,
      }));
    }

    it('guarda la categoría al crear', async () => {
      prisma.product.count.mockResolvedValue(0);
      prisma.product.findFirst.mockResolvedValue(null);
      prisma.product.findMany.mockResolvedValue([]);
      echoCreate();

      const result = await service.createProduct('owner-1', {
        name: 'Agua',
        price: 2_500,
        category: ProductCategory.AGUA,
      });

      expect(result).toMatchObject({ category: ProductCategory.AGUA, sold: 0 });
    });

    it('genera el código P-0001… siguiendo el último del negocio', async () => {
      prisma.product.count.mockResolvedValue(2);
      prisma.product.findFirst.mockResolvedValue(null);
      prisma.product.findMany.mockResolvedValue([
        { code: 'P-0001' },
        { code: 'P-0007' },
      ]);
      echoCreate();

      const result = await service.createProduct('owner-1', {
        name: 'Hielo',
        price: 3_000,
      });

      expect(result.code).toBe('P-0008');
      expect(result.unit).toEqual(unit);
      expect(catalogs.resolvePresentationUnitId).toHaveBeenCalledWith(
        undefined,
      );
    });

    it('usa el código y la unidad que elige el negocio', async () => {
      prisma.product.count.mockResolvedValue(0);
      prisma.product.findFirst.mockResolvedValue(null);
      echoCreate();
      catalogs.resolvePresentationUnitId.mockResolvedValue('u-kg');

      await service.createProduct('owner-1', {
        name: 'Hielo',
        price: 3_000,
        code: 'HIE-1',
        unitId: 'u-kg',
      });

      const data = prisma.product.create.mock.calls[0][0].data;
      expect(data).toMatchObject({ code: 'HIE-1', unitId: 'u-kg' });
    });

    it('no repite el código dentro del negocio', async () => {
      prisma.product.count.mockResolvedValue(1);
      // 1.ª búsqueda: el nombre (libre); 2.ª: el código (ocupado).
      prisma.product.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'p-otro' });

      await expect(
        service.createProduct('owner-1', {
          name: 'Hielo',
          price: 3_000,
          code: 'AGU-1',
        }),
      ).rejects.toThrow(ConflictException);
      expect(prisma.product.create).not.toHaveBeenCalled();
    });

    it('no repite nombres sin importar mayúsculas', async () => {
      prisma.product.count.mockResolvedValue(3);
      prisma.product.findFirst.mockResolvedValue({ id: 'p-water' });

      await expect(
        service.createProduct('owner-1', { name: 'agua', price: 2_000 }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });
});

describe('toSaleDto: consumo pagado con la reserva', () => {
  const at = (minute: number) => new Date(2026, 9, 29, 9, minute);
  const sale = (id: string, total: number, minute: number) => ({
    id,
    total,
    createdAt: at(minute),
  });
  const beers = sale('s-cerveza', 50_000, 20);
  const water = sale('s-agua', 7_000, 46);

  /** Consumo de la reserva visto desde la venta [id]. */
  function dto(
    id: string,
    member: { totalPrice: number; sales: unknown[]; payments: unknown[] },
    group: unknown = null,
    payment: unknown = null,
  ) {
    const own = (member.sales as { id: string; total: number }[]).find(
      (s) => s.id === id,
    );
    return toSaleDto({
      id,
      businessId: 'biz-1',
      reservationId: 'res-1',
      customerName: 'Pepe',
      total: own?.total ?? 7_000,
      note: null,
      status: 'ACTIVE',
      voidReason: null,
      voidedAt: null,
      createdById: null,
      createdAt: new Date(),
      items: [],
      payments: payment ? [payment] : [],
      reservation: {
        start: new Date(),
        court: { name: 'Cancha 2' },
        ...member,
        group,
      },
    } as never);
  }

  it('cancha 60.000 + 50.000 pagados con 110.000; luego 7.000 más', () => {
    const reservation = {
      totalPrice: 60_000,
      sales: [water, beers],
      payments: [{ amount: 110_000 }],
    };
    expect(dto('s-cerveza', reservation)).toMatchObject({
      reservationPaid: true,
      reservationPending: 0,
    });
    expect(dto('s-agua', reservation)).toMatchObject({
      reservationPaid: false,
      reservationPending: 7_000,
    });
  });

  it('un pago parcial cubre parte del consumo', () => {
    const reservation = {
      totalPrice: 60_000,
      sales: [beers],
      payments: [{ amount: 80_000 }],
    };
    expect(dto('s-cerveza', reservation)).toMatchObject({
      reservationPaid: false,
      reservationPending: 30_000,
    });
  });

  it('si no alcanza ni para la cancha, el consumo sigue por cobrar', () => {
    const reservation = {
      totalPrice: 60_000,
      sales: [beers],
      payments: [{ amount: 40_000 }],
    };
    expect(dto('s-cerveza', reservation).reservationPending).toBe(50_000);
  });

  it('en un grupo reparte lo pagado de todas las canchas', () => {
    const self = { totalPrice: 60_000, sales: [beers], payments: [] };
    const other = {
      totalPrice: 60_000,
      sales: [],
      payments: [{ amount: 170_000 }],
    };
    expect(
      dto('s-cerveza', self, { reservations: [self, other] }),
    ).toMatchObject({ reservationPaid: true, reservationPending: 0 });
  });

  it('un consumo cobrado en el momento no depende de la reserva', () => {
    const reservation = { totalPrice: 60_000, sales: [], payments: [] };
    expect(
      dto('s-agua', reservation, null, { method: { code: 'EFECTIVO' } }),
    ).toMatchObject({ reservationPaid: false, reservationPending: 0 });
  });
});
