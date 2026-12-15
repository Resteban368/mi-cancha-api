import { ConflictException, NotFoundException } from '@nestjs/common';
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
import { PaymentConcept, PaymentStatus } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PaymentsService } from './payments.service.js';

const cash = {
  id: 'm-cash',
  code: 'EFECTIVO',
  name: 'Efectivo',
  requiresReference: false,
};
const nequi = {
  id: 'm-nequi',
  code: 'NEQUI',
  name: 'Nequi',
  requiresReference: true,
};

function storedPayment(overrides: Record<string, unknown> = {}) {
  return {
    id: 'pay-1',
    businessId: 'biz-1',
    reservationId: null,
    customerName: 'Camilo',
    amount: 60_000,
    methodId: nequi.id,
    method: { code: nequi.code },
    concept: PaymentConcept.SALDO,
    status: PaymentStatus.PENDING,
    reference: 'M123',
    note: null,
    rejectionReason: null,
    registeredByBusiness: false,
    receivedAt: new Date(),
    updatedAt: new Date(),
    reservation: null,
    ...overrides,
  };
}

/** Reservas que ve el cálculo del saldo: lo que se debe y lo ya pagado. */
function reservationOwing(
  prisma: PrismaMock,
  owed: number,
  paid: number[] = [],
  consumptions = 0,
) {
  prisma.reservation.findFirst.mockResolvedValue({ id: 'res-1', group: null });
  prisma.reservation.updateMany.mockResolvedValue({ count: 1 });
  prisma.reservation.findMany.mockImplementation((args: any) =>
    Promise.resolve(
      args?.select?.consumptionsTotal
        ? [
            {
              id: 'res-1',
              totalPrice: owed,
              consumptionsTotal: consumptions,
              payments: paid.map((amount) => ({ amount })),
            },
          ]
        : [],
    ),
  );
}

describe('PaymentsService', () => {
  let service: PaymentsService;
  let prisma: PrismaMock;
  const catalogs = { resolvePaymentMethod: vi.fn() };
  const cashRegisters = { resolveActiveRegisterId: vi.fn() };
  const cashLimit = {
    assertCanCollect: vi.fn(),
    afterCollect: vi.fn(),
  };

  beforeEach(async () => {
    prisma = createPrismaMock();
    catalogs.resolvePaymentMethod.mockReset();
    cashRegisters.resolveActiveRegisterId.mockReset().mockResolvedValue(null);
    cashLimit.assertCanCollect.mockReset().mockResolvedValue(null);
    cashLimit.afterCollect.mockReset().mockResolvedValue(undefined);
    const moduleRef = await Test.createTestingModule({
      providers: [
        PaymentsService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: BusinessesService,
          useValue: { requireBusinessId: vi.fn().mockResolvedValue('biz-1') },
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
    service = moduleRef.get(PaymentsService);
  });

  describe('create', () => {
    describe('con reserva', () => {
      const dto = {
        customerName: 'Camilo',
        method: 'EFECTIVO',
        concept: PaymentConcept.SALDO,
        reservationId: 'res-1',
      };

      beforeEach(() => {
        catalogs.resolvePaymentMethod.mockResolvedValue(cash);
        prisma.payment.create.mockImplementation(({ data }) =>
          storedPayment({ ...data, method: { code: cash.code } }),
        );
      });

      it('si ya está pagada no recibe otro pago', async () => {
        reservationOwing(prisma, 70_000, [70_000]);
        await expect(
          service.create('owner-1', { ...dto, amount: 70_000 }),
        ).rejects.toThrow('La reserva ya está pagada');
        expect(prisma.payment.create).not.toHaveBeenCalled();
      });

      it('un peso más que el saldo no pasa (40 de saldo, 41 no)', async () => {
        reservationOwing(prisma, 40_000);
        await expect(
          service.create('owner-1', { ...dto, amount: 41_000 }),
        ).rejects.toThrow('supera el saldo');
        expect(prisma.payment.create).not.toHaveBeenCalled();
      });

      it('deja pagar el saldo completo', async () => {
        reservationOwing(prisma, 70_000, [30_000]);
        await service.create('owner-1', { ...dto, amount: 40_000 });
        expect(prisma.payment.create).toHaveBeenCalledTimes(1);
      });

      it('deja pagar menos y queda un restante', async () => {
        reservationOwing(prisma, 70_000);
        await service.create('owner-1', { ...dto, amount: 20_000 });
        expect(prisma.payment.create).toHaveBeenCalledTimes(1);
      });

      it('los consumos suben el saldo a pagar', async () => {
        reservationOwing(prisma, 70_000, [70_000], 15_000);
        await service.create('owner-1', { ...dto, amount: 15_000 });
        expect(prisma.payment.create).toHaveBeenCalledTimes(1);
      });
    });

    it('con la caja en el tope no registra el cobro en efectivo', async () => {
      catalogs.resolvePaymentMethod.mockResolvedValue(cash);
      cashRegisters.resolveActiveRegisterId.mockResolvedValue('reg-1');
      cashLimit.assertCanCollect.mockRejectedValue(
        new ConflictException('La caja llegó al tope'),
      );

      await expect(
        service.create('owner-1', {
          customerName: 'Camilo',
          amount: 50_000,
          method: 'EFECTIVO',
          concept: PaymentConcept.TOTAL,
        }),
      ).rejects.toThrow(ConflictException);

      expect(cashLimit.assertCanCollect).toHaveBeenCalledWith(
        'biz-1',
        'reg-1',
        'EFECTIVO',
      );
      expect(prisma.payment.create).not.toHaveBeenCalled();
      expect(cashLimit.afterCollect).not.toHaveBeenCalled();
    });

    it('al cobrar avisa si la caja subió de nivel', async () => {
      catalogs.resolvePaymentMethod.mockResolvedValue(cash);
      cashRegisters.resolveActiveRegisterId.mockResolvedValue('reg-1');
      cashLimit.assertCanCollect.mockResolvedValue('OK');
      prisma.payment.create.mockImplementation(({ data }) =>
        storedPayment({ ...data, method: { code: cash.code } }),
      );

      await service.create('owner-1', {
        customerName: 'Camilo',
        amount: 50_000,
        method: 'EFECTIVO',
        concept: PaymentConcept.TOTAL,
      });

      expect(cashLimit.afterCollect).toHaveBeenCalledWith(
        'biz-1',
        'reg-1',
        'OK',
      );
    });

    it('registra el pago aprobado y descarta la referencia en efectivo', async () => {
      catalogs.resolvePaymentMethod.mockResolvedValue(cash);
      prisma.payment.create.mockImplementation(({ data }) =>
        storedPayment({ ...data, method: { code: cash.code } }),
      );

      const result = await service.create('owner-1', {
        customerName: 'Camilo',
        amount: 100_000,
        method: 'EFECTIVO',
        concept: PaymentConcept.TOTAL,
        reference: 'ignorada',
      });

      const { data } = prisma.payment.create.mock.calls[0][0];
      expect(data.status).toBe(PaymentStatus.APPROVED);
      expect(data.registeredByBusiness).toBe(true);
      expect(data.reference).toBeNull();
      expect(data.methodId).toBe(cash.id);
      expect(result.method).toBe('EFECTIVO');
    });

    it('la referencia es opcional aunque el método la pida', async () => {
      catalogs.resolvePaymentMethod.mockResolvedValue(nequi);
      prisma.payment.create.mockRejectedValue(new Error('stop'));
      await expect(
        service.create('owner-1', {
          customerName: 'Camilo',
          amount: 100_000,
          method: 'NEQUI',
          concept: PaymentConcept.TOTAL,
          reference: '   ',
        }),
      ).rejects.toThrow('stop');
      expect(prisma.payment.create.mock.calls[0][0].data.reference).toBeNull();
    });

    it('rechaza una reserva que no pertenece al negocio', async () => {
      prisma.reservation.findFirst.mockResolvedValue(null);
      await expect(
        service.create('owner-1', {
          customerName: 'Camilo',
          amount: 100_000,
          method: 'NEQUI',
          concept: PaymentConcept.TOTAL,
          reference: 'M1',
          reservationId: 'res-ajena',
        }),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.payment.create).not.toHaveBeenCalled();
    });
  });

  describe('createSplit', () => {
    const lines = [
      { method: 'EFECTIVO', amount: 30_000 },
      { method: 'NEQUI', amount: 20_000, reference: ' M99 ' },
    ];

    beforeEach(() => {
      catalogs.resolvePaymentMethod.mockImplementation((code: string) =>
        Promise.resolve(code === 'NEQUI' ? nequi : cash),
      );
      reservationOwing(prisma, 50_000);
      prisma.payment.create.mockImplementation(({ data }) =>
        storedPayment({
          ...data,
          id: `pay-${data.methodId}`,
          method: { code: data.methodId === nequi.id ? 'NEQUI' : 'EFECTIVO' },
        }),
      );
    });

    it('crea un pago aprobado por método, con el mismo cliente, concepto y reserva', async () => {
      const result = await service.createSplit('owner-1', {
        customerName: 'Camilo',
        concept: PaymentConcept.SALDO,
        reservationId: 'res-1',
        lines,
      });

      expect(result.map((p) => [p.method, p.amount])).toEqual([
        ['EFECTIVO', 30_000],
        ['NEQUI', 20_000],
      ]);
      const created = prisma.payment.create.mock.calls.map((c) => c[0].data);
      expect(created).toEqual([
        expect.objectContaining({
          reservationId: 'res-1',
          customerName: 'Camilo',
          concept: PaymentConcept.SALDO,
          amount: 30_000,
          status: PaymentStatus.APPROVED,
          registeredByBusiness: true,
          reference: null,
        }),
        expect.objectContaining({ amount: 20_000, reference: 'M99' }),
      ]);
    });

    it('no recibe el pago si la reserva ya está pagada', async () => {
      reservationOwing(prisma, 50_000, [50_000]);
      await expect(
        service.createSplit('owner-1', {
          customerName: 'Camilo',
          concept: PaymentConcept.SALDO,
          reservationId: 'res-1',
          lines,
        }),
      ).rejects.toThrow('ya está pagada');
      expect(prisma.payment.create).not.toHaveBeenCalled();
    });

    it('no recibe partes que juntas superan el saldo', async () => {
      reservationOwing(prisma, 40_000);
      await expect(
        service.createSplit('owner-1', {
          customerName: 'Camilo',
          concept: PaymentConcept.SALDO,
          reservationId: 'res-1',
          lines,
        }),
      ).rejects.toThrow('supera el saldo');
      expect(prisma.payment.create).not.toHaveBeenCalled();
    });

    it('con la caja en el tope no registra ninguna parte', async () => {
      cashLimit.assertCanCollect.mockRejectedValue(
        new ConflictException('La caja llegó al tope'),
      );
      await expect(
        service.createSplit('owner-1', {
          customerName: 'Camilo',
          concept: PaymentConcept.TOTAL,
          lines,
        }),
      ).rejects.toThrow(ConflictException);
      expect(prisma.payment.create).not.toHaveBeenCalled();
    });

    it('avisa una sola vez si la caja subió de nivel', async () => {
      cashRegisters.resolveActiveRegisterId.mockResolvedValue('reg-1');
      cashLimit.assertCanCollect.mockResolvedValue('OK');
      await service.createSplit('owner-1', {
        customerName: 'Camilo',
        concept: PaymentConcept.TOTAL,
        lines,
      });
      expect(cashLimit.afterCollect).toHaveBeenCalledTimes(1);
      expect(cashLimit.afterCollect).toHaveBeenCalledWith(
        'biz-1',
        'reg-1',
        'OK',
      );
    });

    it('rechaza repetir un método', async () => {
      await expect(
        service.createSplit('owner-1', {
          customerName: 'Camilo',
          concept: PaymentConcept.TOTAL,
          lines: [
            { method: 'EFECTIVO', amount: 10_000 },
            { method: 'efectivo', amount: 5_000 },
          ],
        }),
      ).rejects.toThrow(/una sola vez/);
      expect(prisma.payment.create).not.toHaveBeenCalled();
    });

    it('una reserva que no es del negocio da 404', async () => {
      prisma.reservation.findFirst.mockResolvedValue(null);
      await expect(
        service.createSplit('owner-1', {
          customerName: 'Camilo',
          concept: PaymentConcept.TOTAL,
          reservationId: 'otra',
          lines,
        }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('approve / reject', () => {
    it('aprueba solo pagos pendientes del negocio', async () => {
      prisma.payment.updateMany.mockResolvedValue({ count: 1 });
      prisma.payment.findFirst.mockResolvedValue(
        storedPayment({ status: PaymentStatus.APPROVED }),
      );

      const result = await service.approve('owner-1', 'pay-1');

      expect(prisma.payment.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'pay-1',
          businessId: 'biz-1',
          status: PaymentStatus.PENDING,
        },
        data: { status: PaymentStatus.APPROVED },
      });
      expect(result.status).toBe(PaymentStatus.APPROVED);
    });

    it('no aprueba un pago en línea si la reserva ya se pagó', async () => {
      reservationOwing(prisma, 70_000, [70_000]);
      prisma.payment.findFirst.mockResolvedValue(
        storedPayment({ reservationId: 'res-1', amount: 70_000 }),
      );
      await expect(service.approve('owner-1', 'pay-1')).rejects.toThrow(
        'La reserva ya está pagada',
      );
      expect(prisma.payment.updateMany).not.toHaveBeenCalled();
    });

    it('lanza 409 si el pago ya estaba validado', async () => {
      prisma.payment.updateMany.mockResolvedValue({ count: 0 });
      prisma.payment.findFirst.mockResolvedValue(
        storedPayment({ status: PaymentStatus.REJECTED }),
      );
      await expect(service.approve('owner-1', 'pay-1')).rejects.toThrow(
        ConflictException,
      );
    });

    it('lanza 404 si el pago no existe', async () => {
      prisma.payment.updateMany.mockResolvedValue({ count: 0 });
      prisma.payment.findFirst.mockResolvedValue(null);
      await expect(
        service.reject('owner-1', 'pay-x', { reason: 'No coincide' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('guarda el motivo al rechazar', async () => {
      prisma.payment.updateMany.mockResolvedValue({ count: 1 });
      prisma.payment.findFirst.mockResolvedValue(
        storedPayment({
          status: PaymentStatus.REJECTED,
          rejectionReason: 'No coincide',
        }),
      );

      const result = await service.reject('owner-1', 'pay-1', {
        reason: 'No coincide',
      });

      expect(prisma.payment.updateMany.mock.calls[0][0].data).toEqual({
        status: PaymentStatus.REJECTED,
        rejectionReason: 'No coincide',
      });
      expect(result.rejectionReason).toBe('No coincide');
    });
  });
});
