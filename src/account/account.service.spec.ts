import { Test } from '@nestjs/testing';
import {
  createPrismaMock,
  PrismaMock,
} from '../../test/support/prisma-mock.js';
import { UserRole } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { AccountService } from './account.service.js';

describe('AccountService', () => {
  let service: AccountService;
  let prisma: PrismaMock;
  const notifications = { notifySubscriptionExpiring: vi.fn() };

  beforeEach(async () => {
    prisma = createPrismaMock();
    notifications.notifySubscriptionExpiring
      .mockReset()
      .mockResolvedValue(undefined);
    prisma.subscription.updateMany.mockResolvedValue({ count: 1 });
    const moduleRef = await Test.createTestingModule({
      providers: [
        AccountService,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationsService, useValue: notifications },
      ],
    }).compile();
    service = moduleRef.get(AccountService);

    prisma.user.findUnique.mockResolvedValue({
      displayName: 'Andrés',
      email: 'a@b.co',
      phone: null,
      role: UserRole.ADMIN_NEGOCIO,
      verified: true,
      business: {
        _count: { courts: 1 },
        subscription: {
          id: 'sub-1',
          months: 3,
          expiryNoticeAt: null,
          since: new Date('2026-01-01'),
          nextPayment: new Date('2099-01-01'),
          isActive: true,
          autoBilling: false,
          trialEndsAt: null,
          plan: {
            name: 'Básico',
            monthlyPrice: 89_000,
            courtLimit: 3,
            benefits: [],
          },
        },
      },
    });
  });

  it('ofrece el plan más barato que cuesta más que el actual', async () => {
    prisma.plan.findFirst.mockResolvedValue({ name: 'Pro' });

    const account = await service.getAccount('u1');

    expect(account.subscription?.nextPlanName).toBe('Pro');
    expect(prisma.plan.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { monthlyPrice: { gt: 89_000 } },
        orderBy: [{ monthlyPrice: 'asc' }, { courtLimit: 'asc' }],
      }),
    );
  });

  it('sin un plan más caro no ofrece cambio', async () => {
    prisma.plan.findFirst.mockResolvedValue(null);

    const account = await service.getAccount('u1');

    expect(account.subscription?.nextPlanName).toBeNull();
  });

  describe('vencimiento del plan de pago', () => {
    const DAY = 86_400_000;
    async function accountEndingIn(
      days: number,
      extra: Record<string, unknown> = {},
    ) {
      const base = await prisma.user.findUnique({ where: { id: 'u1' } });
      prisma.user.findUnique.mockResolvedValue({
        ...base,
        business: {
          ...base.business,
          id: 'biz-1',
          subscription: {
            ...base.business.subscription,
            nextPayment: new Date(Date.now() + days * DAY),
            ...extra,
          },
        },
      });
      prisma.plan.findFirst.mockResolvedValue(null);
      return service.getAccount('u1');
    }

    it('expone los meses y los días que le quedan', async () => {
      const account = await accountEndingIn(10.5);
      expect(account.subscription).toMatchObject({
        months: 3,
        planDaysLeft: 11,
        inGrace: false,
        planExpired: false,
        isActive: true,
      });
      expect(notifications.notifySubscriptionExpiring).not.toHaveBeenCalled();
    });

    it('a 3 días del vencimiento avisa una sola vez y marca el aviso', async () => {
      const account = await accountEndingIn(2.5);
      expect(account.subscription?.planDaysLeft).toBe(3);
      expect(notifications.notifySubscriptionExpiring).toHaveBeenCalledWith(
        expect.objectContaining({ businessId: 'biz-1', planName: 'Básico' }),
      );
      expect(prisma.subscription.updateMany).toHaveBeenCalledWith({
        where: { id: 'sub-1', expiryNoticeAt: null },
        data: { expiryNoticeAt: expect.any(Date) },
      });
    });

    it('si ya se avisó en este periodo no vuelve a avisar', async () => {
      await accountEndingIn(2, { expiryNoticeAt: new Date() });
      expect(notifications.notifySubscriptionExpiring).not.toHaveBeenCalled();
      expect(prisma.subscription.updateMany).not.toHaveBeenCalled();
    });

    it('si otra petición ya lo marcó, no duplica el aviso', async () => {
      prisma.subscription.updateMany.mockResolvedValue({ count: 0 });
      await accountEndingIn(2);
      expect(notifications.notifySubscriptionExpiring).not.toHaveBeenCalled();
    });

    it('en los días de gracia sigue activo y avisa (si no se había avisado)', async () => {
      const account = await accountEndingIn(-1);
      expect(account.subscription).toMatchObject({
        inGrace: true,
        planExpired: false,
        isActive: true,
      });
      expect(notifications.notifySubscriptionExpiring).toHaveBeenCalled();
    });

    it('pasada la gracia queda inactivo y ya no avisa', async () => {
      const account = await accountEndingIn(-4);
      expect(account.subscription).toMatchObject({
        planExpired: true,
        isActive: false,
      });
      expect(notifications.notifySubscriptionExpiring).not.toHaveBeenCalled();
    });

    it('la prueba gratuita no genera este aviso', async () => {
      await accountEndingIn(2, { trialEndsAt: new Date(Date.now() + 2 * DAY) });
      expect(notifications.notifySubscriptionExpiring).not.toHaveBeenCalled();
    });
  });

  it('el total que ve el negocio incluye el descuento', async () => {
    const base = await prisma.user.findUnique({ where: { id: 'u1' } });
    prisma.user.findUnique.mockResolvedValue({
      ...base,
      business: {
        ...base.business,
        id: 'biz-1',
        subscription: {
          ...base.business.subscription,
          discountType: 'PERCENT',
          discountValue: 10,
        },
      },
    });
    prisma.plan.findFirst.mockResolvedValue(null);

    const account = await service.getAccount('u1');

    expect(account.subscription).toMatchObject({
      monthlyPrice: 89_000,
      discountAmount: 8_900,
      totalMonthlyPrice: 80_100,
    });
  });
});
