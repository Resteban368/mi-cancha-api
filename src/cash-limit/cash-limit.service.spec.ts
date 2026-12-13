import { ConflictException } from '@nestjs/common';
import {
  createPrismaMock,
  PrismaMock,
} from '../../test/support/prisma-mock.js';
import type { BusinessesService } from '../businesses/businesses.service.js';
import { CashMovementType } from '../generated/prisma/enums.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { CashLimitService, limitStatus } from './cash-limit.service.js';
import { CashLimitLevel } from './dto/cash-limit.dto.js';

describe('limitStatus', () => {
  it('OK por debajo del aviso, WARNING desde el 90%, REACHED al llegar', () => {
    expect(limitStatus(1_799_999, 2_000_000, 90).level).toBe(CashLimitLevel.OK);
    expect(limitStatus(1_800_000, 2_000_000, 90).level).toBe(
      CashLimitLevel.WARNING,
    );
    expect(limitStatus(1_999_999, 2_000_000, 90).level).toBe(
      CashLimitLevel.WARNING,
    );
    expect(limitStatus(2_000_000, 2_000_000, 90).level).toBe(
      CashLimitLevel.REACHED,
    );
    expect(limitStatus(2_500_000, 2_000_000, 90).level).toBe(
      CashLimitLevel.REACHED,
    );
  });

  it('el porcentaje de aviso es configurable', () => {
    expect(limitStatus(1_500_000, 2_000_000, 75).level).toBe(
      CashLimitLevel.WARNING,
    );
    expect(limitStatus(1_500_000, 2_000_000, 80).level).toBe(CashLimitLevel.OK);
  });

  it('da el porcentaje y lo que falta', () => {
    expect(limitStatus(500_000, 2_000_000, 90)).toMatchObject({
      percent: 25,
      remaining: 1_500_000,
    });
    expect(limitStatus(2_300_000, 2_000_000, 90)).toMatchObject({
      percent: 115,
      remaining: 0,
    });
  });
});

describe('CashLimitService', () => {
  let prisma: PrismaMock;
  let notifications: { notifyCashLimit: ReturnType<typeof vi.fn> };
  let service: CashLimitService;

  const setLimit = (cashLimit: number | null, warn = 90) =>
    prisma.business.findUnique.mockResolvedValue({
      cashLimit,
      cashLimitWarnPercent: warn,
    });

  /** Caja única abierta con base 100.000, efectivo cobrado y movimientos. */
  const openSession = (
    collected: number,
    over: { movements?: object[]; expenses?: object[] } = {},
  ) => {
    prisma.cashSession.findFirst.mockResolvedValue({
      openingCash: 100_000,
      openedAt: new Date('2026-12-13T08:00:00Z'),
      movements: over.movements ?? [],
      expenses: over.expenses ?? [],
    });
    prisma.payment.aggregate.mockResolvedValue({ _sum: { amount: collected } });
  };

  beforeEach(() => {
    prisma = createPrismaMock();
    notifications = { notifyCashLimit: vi.fn().mockResolvedValue(undefined) };
    service = new CashLimitService(
      prisma as unknown as PrismaService,
      {
        requireSalesModule: vi.fn().mockResolvedValue('biz-1'),
      } as unknown as BusinessesService,
      notifications as unknown as NotificationsService,
    );
  });

  describe('assertCanCollect', () => {
    it('sin tope no hace nada', async () => {
      setLimit(null);
      await expect(
        service.assertCanCollect('biz-1', null, 'EFECTIVO'),
      ).resolves.toBeNull();
      expect(prisma.cashSession.findFirst).not.toHaveBeenCalled();
    });

    it('solo mira los cobros en efectivo', async () => {
      setLimit(1_000_000);
      await expect(
        service.assertCanCollect('biz-1', null, 'NEQUI'),
      ).resolves.toBeNull();
      expect(prisma.business.findUnique).not.toHaveBeenCalled();
    });

    it('sin caja abierta no bloquea', async () => {
      setLimit(1_000_000);
      prisma.cashSession.findFirst.mockResolvedValue(null);
      await expect(
        service.assertCanCollect('biz-1', null, 'EFECTIVO'),
      ).resolves.toBeNull();
    });

    it('devuelve el nivel actual mientras no llegue al tope', async () => {
      setLimit(1_000_000);
      openSession(800_000); // 100.000 + 800.000 = 900.000 → 90%
      await expect(
        service.assertCanCollect('biz-1', null, 'EFECTIVO'),
      ).resolves.toBe(CashLimitLevel.WARNING);
    });

    it('al llegar al tope rechaza con 409 y el código CASH_LIMIT_REACHED', async () => {
      setLimit(1_000_000);
      openSession(900_000); // 1.000.000
      const error = await service
        .assertCanCollect('biz-1', null, 'EFECTIVO')
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'CASH_LIMIT_REACHED',
        limit: 1_000_000,
        cash: 1_000_000,
      });
    });

    it('una recogida baja el efectivo y vuelve a dejar cobrar', async () => {
      setLimit(1_000_000);
      openSession(900_000, {
        movements: [{ type: CashMovementType.RETIRO, amount: 600_000 }],
      });
      await expect(
        service.assertCanCollect('biz-1', null, 'EFECTIVO'),
      ).resolves.toBe(CashLimitLevel.OK);
    });

    it('los pagos en efectivo a proveedores y los ingresos cuentan', async () => {
      setLimit(1_000_000);
      openSession(850_000, {
        movements: [{ type: CashMovementType.INGRESO, amount: 50_000 }],
        expenses: [{ amount: 200_000 }],
      });
      prisma.business.findUniqueOrThrow.mockResolvedValue({
        cashLimit: 1_000_000,
        cashLimitWarnPercent: 90,
      });
      // 100.000 + 850.000 + 50.000 − 200.000 = 800.000
      const status = (await service.get('owner-1')).status;
      expect(status?.cash).toBe(800_000);
    });

    it('con cajeros mide el turno activo de esa caja', async () => {
      setLimit(500_000);
      prisma.cashShift.findFirst.mockResolvedValue({
        openingCash: 50_000,
        openedAt: new Date('2026-12-13T08:00:00Z'),
        movements: [],
        expenses: [],
      });
      prisma.payment.aggregate.mockResolvedValue({ _sum: { amount: 450_000 } });

      await expect(
        service.assertCanCollect('biz-1', 'reg-1', 'EFECTIVO'),
      ).rejects.toThrow(ConflictException);
      expect(prisma.cashSession.findFirst).not.toHaveBeenCalled();
      expect(prisma.payment.aggregate.mock.calls[0][0].where).toMatchObject({
        registerId: 'reg-1',
        status: 'APPROVED',
        method: { code: 'EFECTIVO' },
      });
    });
  });

  describe('afterCollect', () => {
    it('avisa al cruzar el porcentaje de aviso', async () => {
      setLimit(1_000_000);
      openSession(800_000); // 90%
      await service.afterCollect('biz-1', null, CashLimitLevel.OK);
      expect(notifications.notifyCashLimit).toHaveBeenCalledWith(
        expect.objectContaining({
          businessId: 'biz-1',
          level: CashLimitLevel.WARNING,
          cash: 900_000,
          limit: 1_000_000,
          percent: 90,
        }),
      );
    });

    it('avisa al llegar al tope, con el nombre de la caja', async () => {
      setLimit(1_000_000);
      prisma.cashShift.findFirst.mockResolvedValue({
        openingCash: 0,
        openedAt: new Date(),
        movements: [],
        expenses: [],
      });
      prisma.payment.aggregate.mockResolvedValue({
        _sum: { amount: 1_050_000 },
      });
      prisma.cashRegister.findUnique.mockResolvedValue({ name: 'Caja 2' });
      await service.afterCollect('biz-1', 'reg-2', CashLimitLevel.WARNING);
      expect(notifications.notifyCashLimit).toHaveBeenCalledWith(
        expect.objectContaining({
          level: CashLimitLevel.REACHED,
          registerName: 'Caja 2',
        }),
      );
    });

    it('no repite el aviso si el nivel no cambió', async () => {
      setLimit(1_000_000);
      openSession(850_000); // sigue en WARNING
      await service.afterCollect('biz-1', null, CashLimitLevel.WARNING);
      expect(notifications.notifyCashLimit).not.toHaveBeenCalled();
    });

    it('si no aplicaba antes (null) no avisa', async () => {
      await service.afterCollect('biz-1', null, null);
      expect(prisma.business.findUnique).not.toHaveBeenCalled();
    });

    it('si el aviso falla no rompe el cobro', async () => {
      setLimit(1_000_000);
      openSession(800_000);
      notifications.notifyCashLimit.mockRejectedValue(new Error('push caído'));
      await expect(
        service.afterCollect('biz-1', null, CashLimitLevel.OK),
      ).resolves.toBeUndefined();
    });
  });

  describe('get / update', () => {
    it('sin tope devuelve limit null y sin estado', async () => {
      prisma.business.findUniqueOrThrow.mockResolvedValue({
        cashLimit: null,
        cashLimitWarnPercent: 90,
      });
      await expect(service.get('owner-1')).resolves.toEqual({
        limit: null,
        warnPercent: 90,
        status: null,
      });
    });

    it('con tope y caja abierta da el estado', async () => {
      prisma.business.findUniqueOrThrow.mockResolvedValue({
        cashLimit: 1_000_000,
        cashLimitWarnPercent: 80,
      });
      openSession(700_000); // 800.000 → 80%
      const dto = await service.get('owner-1');
      expect(dto.limit).toBe(1_000_000);
      expect(dto.status).toMatchObject({
        cash: 800_000,
        percent: 80,
        level: CashLimitLevel.WARNING,
      });
    });

    it('guarda el tope y el porcentaje; null quita el tope', async () => {
      prisma.business.findUniqueOrThrow.mockResolvedValue({
        cashLimit: null,
        cashLimitWarnPercent: 85,
      });
      await service.update('owner-1', { limit: 2_000_000, warnPercent: 85 });
      expect(prisma.business.update.mock.calls[0][0].data).toEqual({
        cashLimit: 2_000_000,
        cashLimitWarnPercent: 85,
      });
      await service.update('owner-1', { limit: null });
      expect(prisma.business.update.mock.calls[1][0].data).toEqual({
        cashLimit: null,
      });
    });
  });
});
