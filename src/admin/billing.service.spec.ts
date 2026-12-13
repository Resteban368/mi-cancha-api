import { ConflictException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { vi } from 'vitest';
import {
  createPrismaMock,
  PrismaMock,
} from '../../test/support/prisma-mock.js';
import { SubscriptionPaymentMethod } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { BillingService } from './billing.service.js';
import { ClientsService } from './clients.service.js';

const DAY = 24 * 60 * 60 * 1000;
const inDays = (n: number) => new Date(Date.now() + n * DAY);

describe('BillingService', () => {
  let service: BillingService;
  let prisma: PrismaMock;
  const clients = { updateSubscription: vi.fn() };

  beforeEach(async () => {
    prisma = createPrismaMock();
    clients.updateSubscription.mockReset();
    const moduleRef = await Test.createTestingModule({
      providers: [
        BillingService,
        { provide: PrismaService, useValue: prisma },
        { provide: ClientsService, useValue: clients },
      ],
    }).compile();
    service = moduleRef.get(BillingService);
  });

  describe('registerPayment', () => {
    const paidPlan = (nextPayment: Date) => ({
      planId: 'plan-1',
      trialEndsAt: null,
      nextPayment,
      plan: { name: 'Mi Cancha' },
    });
    const stored = (over = {}) => ({
      id: 'pay-1',
      businessId: 'biz-1',
      business: { name: 'Canchas del Norte' },
      amount: 89_000,
      method: SubscriptionPaymentMethod.TRANSFERENCIA,
      account: 'Bancolombia 1234',
      reference: 'R-1',
      paidAt: new Date(),
      months: 1,
      periodStart: new Date(),
      periodEnd: new Date(),
      planName: 'Mi Cancha',
      note: null,
      createdAt: new Date(),
      ...over,
    });
    const transfer = {
      amount: 89_000,
      method: SubscriptionPaymentMethod.TRANSFERENCIA,
      account: ' Bancolombia 1234 ',
      reference: ' R-1 ',
    };

    beforeEach(() => {
      prisma.subscriptionPayment.findFirst.mockResolvedValue(null);
      prisma.subscriptionPayment.create.mockImplementation(({ data }) =>
        Promise.resolve(stored(data)),
      );
    });

    it('renueva el plan y guarda el pago con el periodo cubierto', async () => {
      const ends = inDays(10);
      const newEnd = inDays(40);
      prisma.business.findUnique.mockResolvedValue({
        id: 'biz-1',
        name: 'Canchas del Norte',
        subscription: paidPlan(ends),
      });
      clients.updateSubscription.mockResolvedValue({
        nextPayment: newEnd,
        plan: { name: 'Mi Cancha' },
      });

      const result = await service.registerPayment(
        'biz-1',
        { ...transfer, months: 1 },
        'admin-1',
      );

      expect(clients.updateSubscription).toHaveBeenCalledWith('biz-1', {
        planId: undefined,
        courts: undefined,
        months: 1,
      });
      expect(
        prisma.subscriptionPayment.create.mock.calls[0][0].data,
      ).toMatchObject({
        businessId: 'biz-1',
        amount: 89_000,
        account: 'Bancolombia 1234',
        reference: 'R-1',
        months: 1,
        periodStart: ends,
        periodEnd: newEnd,
        planName: 'Mi Cancha',
        createdById: 'admin-1',
      });
      expect(result.businessName).toBe('Canchas del Norte');
    });

    it('si el plan ya venció, el periodo empieza hoy', async () => {
      prisma.business.findUnique.mockResolvedValue({
        id: 'biz-1',
        subscription: paidPlan(inDays(-20)),
      });
      clients.updateSubscription.mockResolvedValue({
        nextPayment: inDays(30),
        plan: { name: 'Mi Cancha' },
      });

      await service.registerPayment('biz-1', transfer, 'admin-1');

      const start = prisma.subscriptionPayment.create.mock.calls[0][0].data
        .periodStart as Date;
      expect(Math.abs(start.getTime() - Date.now())).toBeLessThan(5000);
    });

    it('un cliente en prueba paga eligiendo plan', async () => {
      prisma.business.findUnique.mockResolvedValue({
        id: 'biz-1',
        subscription: {
          planId: 'trial',
          trialEndsAt: inDays(3),
          nextPayment: inDays(3),
          plan: { name: 'Prueba' },
        },
      });
      clients.updateSubscription.mockResolvedValue({
        nextPayment: inDays(90),
        plan: { name: 'Mi Cancha' },
      });

      await service.registerPayment(
        'biz-1',
        { ...transfer, planId: 'plan-1', months: 3 },
        'admin-1',
      );

      expect(clients.updateSubscription).toHaveBeenCalledWith('biz-1', {
        planId: 'plan-1',
        courts: undefined,
        months: 3,
      });
      expect(
        prisma.subscriptionPayment.create.mock.calls[0][0].data,
      ).toMatchObject({ planName: 'Mi Cancha', months: 3 });
    });

    it('el efectivo no exige cuenta ni referencia', async () => {
      prisma.business.findUnique.mockResolvedValue({
        id: 'biz-1',
        subscription: paidPlan(inDays(5)),
      });
      clients.updateSubscription.mockResolvedValue({
        nextPayment: inDays(35),
        plan: { name: 'Mi Cancha' },
      });

      await service.registerPayment(
        'biz-1',
        { amount: 89_000, method: SubscriptionPaymentMethod.EFECTIVO },
        'admin-1',
      );

      expect(
        prisma.subscriptionPayment.create.mock.calls[0][0].data,
      ).toMatchObject({ account: null, reference: null });
    });

    it('sin cuenta o sin referencia (no efectivo) lo rechaza y no renueva', async () => {
      prisma.business.findUnique.mockResolvedValue({
        id: 'biz-1',
        subscription: paidPlan(inDays(5)),
      });
      await expect(
        service.registerPayment(
          'biz-1',
          {
            amount: 1,
            method: SubscriptionPaymentMethod.NEQUI,
            reference: 'x',
          },
          'admin-1',
        ),
      ).rejects.toThrow(ConflictException);
      await expect(
        service.registerPayment(
          'biz-1',
          { amount: 1, method: SubscriptionPaymentMethod.BRE_B, account: 'x' },
          'admin-1',
        ),
      ).rejects.toThrow(ConflictException);
      expect(clients.updateSubscription).not.toHaveBeenCalled();
    });

    it('rechaza una referencia ya registrada y no renueva', async () => {
      prisma.business.findUnique.mockResolvedValue({
        id: 'biz-1',
        subscription: paidPlan(inDays(5)),
      });
      prisma.subscriptionPayment.findFirst.mockResolvedValue({
        business: { name: 'Otro negocio' },
        paidAt: new Date(),
      });

      await expect(
        service.registerPayment('biz-1', transfer, 'admin-1'),
      ).rejects.toThrow(/Otro negocio/);
      expect(clients.updateSubscription).not.toHaveBeenCalled();
      expect(prisma.subscriptionPayment.create).not.toHaveBeenCalled();
    });

    it('si el plan no se puede renovar (p. ej. en prueba sin plan) no guarda el pago', async () => {
      prisma.business.findUnique.mockResolvedValue({
        id: 'biz-1',
        subscription: {
          planId: 'trial',
          trialEndsAt: inDays(3),
          nextPayment: inDays(3),
          plan: { name: 'Prueba' },
        },
      });
      clients.updateSubscription.mockRejectedValue(
        new ConflictException('El cliente está en prueba gratuita'),
      );

      await expect(
        service.registerPayment('biz-1', transfer, 'admin-1'),
      ).rejects.toThrow(ConflictException);
      expect(prisma.subscriptionPayment.create).not.toHaveBeenCalled();
    });

    it('un cliente inexistente da 404', async () => {
      prisma.business.findUnique.mockResolvedValue(null);
      await expect(
        service.registerPayment('nada', transfer, 'admin-1'),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('payments', () => {
    it('filtra, pagina y suma lo cobrado', async () => {
      prisma.subscriptionPayment.findMany.mockResolvedValue([]);
      prisma.subscriptionPayment.count.mockResolvedValue(0);
      prisma.subscriptionPayment.aggregate.mockResolvedValue({
        _sum: { amount: 250_000 },
      });

      const page = await service.payments({
        page: 2,
        pageSize: 10,
        search: ' norte ',
        method: SubscriptionPaymentMethod.NEQUI,
        to: '2026-12-31',
      });

      const args = prisma.subscriptionPayment.findMany.mock.calls[0][0];
      expect(args).toMatchObject({ skip: 10, take: 10 });
      expect(args.where.method).toBe('NEQUI');
      expect(args.where.OR).toHaveLength(3);
      expect(args.where.paidAt.lt).toEqual(
        new Date('2027-01-01T00:00:00.000Z'),
      );
      expect(page.totalAmount).toBe(250_000);
    });
  });

  describe('overview', () => {
    const owner = (lastLoginAt: Date | null = null) => ({
      displayName: 'Marcela',
      phone: '3001112233',
      lastLoginAt,
    });
    const sub = (
      id: string,
      over: Record<string, unknown> = {},
      business: Record<string, unknown> = {},
    ) => ({
      businessId: id,
      isActive: true,
      courts: null,
      trialEndsAt: null,
      nextPayment: inDays(60),
      discountType: null,
      discountValue: null,
      plan: {
        name: 'Mi Cancha',
        monthlyPrice: 89_000,
        courtLimit: 1,
        pricedByCourts: false,
        courtPrices: [],
      },
      business: {
        id,
        name: `Negocio ${id}`,
        createdAt: inDays(-100),
        salesModuleEnabled: false,
        owner: owner(inDays(-1)),
        _count: { courts: 2 },
        ...business,
      },
      ...over,
    });

    beforeEach(() => {
      prisma.billingSettings.findUnique.mockResolvedValue({
        salesModulePrice: 999,
      });
      prisma.subscriptionPayment.aggregate.mockResolvedValue({
        _sum: { amount: 500_000 },
      });
      prisma.reservation.groupBy.mockResolvedValue([]);
      prisma.sale.groupBy.mockResolvedValue([]);
      prisma.subscriptionPayment.groupBy.mockResolvedValue([]);
    });

    it('clasifica los próximos a cobrar y ordena por fecha', async () => {
      prisma.subscription.findMany.mockResolvedValue([
        sub('lejos', { nextPayment: inDays(40) }),
        sub('pronto', { nextPayment: inDays(3) }),
        sub('gracia', { nextPayment: inDays(-1) }),
        sub('vencido', { nextPayment: inDays(-10) }),
        sub('prueba', { trialEndsAt: inDays(2), nextPayment: inDays(2) }),
        sub('prueba-vencida', {
          trialEndsAt: inDays(-2),
          nextPayment: inDays(-2),
        }),
      ]);

      const { upcoming, summary } = await service.overview({
        dueDays: 7,
        inactiveDays: 14,
      });

      expect(upcoming.map((u) => [u.businessId, u.state])).toEqual([
        ['vencido', 'EXPIRED'],
        ['prueba-vencida', 'TRIAL_EXPIRED'],
        ['gracia', 'GRACE'],
        ['prueba', 'TRIAL_ENDING'],
        ['pronto', 'DUE_SOON'],
      ]);
      expect(summary).toMatchObject({
        dueSoon: 1,
        inGrace: 1,
        expired: 2,
        trialEnding: 1,
        collectedThisMonth: 500_000,
        // solo planes de pago: pronto + gracia + vencido
        expectedDue: 89_000 * 3,
      });
    });

    it('el total mensual incluye módulo y descuento', async () => {
      prisma.subscription.findMany.mockResolvedValue([
        sub(
          'a',
          {
            nextPayment: inDays(2),
            discountType: 'AMOUNT',
            discountValue: 9_000,
          },
          { salesModuleEnabled: true },
        ),
      ]);
      const { upcoming } = await service.overview({
        dueDays: 7,
        inactiveDays: 14,
      });
      expect(upcoming[0].monthlyTotal).toBe(89_000 + 999 - 9_000);
    });

    it('marca sin actividad por días y por canchas, con la última actividad real', async () => {
      prisma.subscription.findMany.mockResolvedValue([
        sub('activo', {}, { owner: owner(inDays(-1)) }),
        sub('dormido', {}, { owner: owner(inDays(-30)) }),
        sub('reservo', {}, { owner: owner(inDays(-30)) }),
        sub('sin-canchas', {}, { _count: { courts: 0 } }),
        sub('nunca', {}, { owner: owner(null), createdAt: inDays(-40) }),
      ]);
      prisma.reservation.groupBy.mockResolvedValue([
        { businessId: 'reservo', _max: { createdAt: inDays(-2) } },
      ]);

      const { inactive, summary } = await service.overview({
        dueDays: 7,
        inactiveDays: 14,
      });

      expect(inactive.map((i) => [i.businessId, i.reasons])).toEqual([
        ['nunca', ['NO_ACTIVITY']],
        ['dormido', ['NO_ACTIVITY']],
        ['sin-canchas', ['NO_COURTS']],
      ]);
      expect(inactive[0].daysInactive).toBe(40);
      expect(summary.inactive).toBe(3);
    });
  });
});
