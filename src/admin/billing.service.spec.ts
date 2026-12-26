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
      courts: null,
      planMonthly: 0,
      salesModuleMonthly: 0,
      discountMonthly: 0,
      discountLabel: null,
      totalDue: 0,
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
      // El día se cuenta en hora de Colombia (UTC−5), hasta el último milisegundo.
      expect(args.where.paidAt.lte).toEqual(
        new Date('2027-01-01T04:59:59.999Z'),
      );
      expect(page.totalAmount).toBe(250_000);
    });
  });

  describe('pago que no se puede guardar', () => {
    it('deja la suscripción como estaba', async () => {
      const before = {
        planId: 'prueba',
        trialEndsAt: inDays(5),
        nextPayment: inDays(5),
        months: null,
        plan: { name: 'Prueba' },
      };
      prisma.business.findUnique.mockResolvedValue({
        id: 'biz-1',
        name: 'Canchas',
        salesModuleEnabled: false,
        subscription: before,
      });
      clients.updateSubscription.mockResolvedValue({
        nextPayment: inDays(30),
        plan: { name: 'Pro' },
      });
      prisma.subscriptionPayment.create.mockRejectedValue(
        new Error('falta una columna'),
      );
      const update = vi.fn();
      Object.assign(prisma, { subscription: { update } });

      await expect(
        service.registerPayment(
          'biz-1',
          { amount: 1, method: SubscriptionPaymentMethod.EFECTIVO },
          'admin-1',
        ),
      ).rejects.toThrow('falta una columna');

      expect(update).toHaveBeenCalledWith({
        where: { businessId: 'biz-1' },
        data: {
          planId: 'prueba',
          trialEndsAt: before.trialEndsAt,
          nextPayment: before.nextPayment,
          months: null,
        },
      });
    });
  });

  describe('invoice', () => {
    it('genera el PDF del pago con su consecutivo en el nombre', async () => {
      prisma.subscriptionPayment.findFirst.mockResolvedValue({
        id: 'pay-1',
        number: 12,
        businessId: 'biz-1',
        amount: 80_000,
        method: SubscriptionPaymentMethod.EFECTIVO,
        account: null,
        reference: null,
        paidAt: new Date(),
        months: 1,
        periodStart: new Date(),
        periodEnd: inDays(30),
        planName: 'Pro',
        courts: null,
        planMonthly: 90_000,
        salesModuleMonthly: 0,
        discountMonthly: 10_000,
        discountLabel: 'Descuento fijo',
        totalDue: 80_000,
        note: null,
        createdAt: new Date(),
        business: {
          name: 'Canchas Niño',
          address: 'Cra 1',
          city: null,
          owner: { displayName: 'Ana', phone: null, email: null },
        },
      });

      const { filename, buffer } = await service.invoice('pay-1');

      expect(filename).toBe('comprobante-MC-000012-canchas-nino.pdf');
      expect(buffer.subarray(0, 4).toString()).toBe('%PDF');
    });
  });

  describe('historial del negocio', () => {
    it('solo busca el comprobante entre los pagos de ese dueño', async () => {
      prisma.subscriptionPayment.findFirst.mockResolvedValue(null);

      await expect(service.ownInvoice('dueno-1', 'pago-ajeno')).rejects.toThrow(
        NotFoundException,
      );
      expect(
        prisma.subscriptionPayment.findFirst.mock.calls[0][0].where,
      ).toEqual({ id: 'pago-ajeno', business: { ownerId: 'dueno-1' } });
    });

    it('no entrega la nota, la cuenta ni quién registró el pago', async () => {
      prisma.subscriptionPayment.findMany.mockResolvedValue([
        {
          id: 'p1',
          number: 1,
          amount: 80_000,
          account: 'Nequi 300',
          note: 'apunte interno',
          createdById: 'admin-1',
          months: 1,
          planMonthly: 90_000,
          salesModuleMonthly: 0,
          totalDue: 80_000,
        },
      ]);

      const [payment] = await service.ownPayments('dueno-1');

      expect(payment.discountTotal).toBe(10_000);
      expect(payment).not.toHaveProperty('note');
      expect(payment).not.toHaveProperty('account');
      expect(payment).not.toHaveProperty('createdById');
    });
  });

  describe('desglose del cobro', () => {
    const plan = (over = {}) => ({
      id: 'plan-1',
      name: 'Mi Cancha · según canchas',
      monthlyPrice: 0,
      courtLimit: 1,
      pricedByCourts: true,
      courtPrices: [89_000, 160_000, 220_000],
      ...over,
    });
    const business = (subscription: unknown, over = {}) => ({
      id: 'biz-1',
      name: 'Canchas del Norte',
      salesModuleEnabled: true,
      _count: { courts: 1 },
      subscription,
      ...over,
    });
    const paid = (over = {}) => ({
      planId: 'plan-1',
      trialEndsAt: null,
      nextPayment: inDays(10),
      courts: 1,
      discountType: null,
      discountValue: null,
      discountReason: null,
      plan: plan(),
      ...over,
    });

    beforeEach(() => {
      prisma.billingSettings.findUnique.mockResolvedValue({
        salesModulePrice: 1_000,
      });
    });

    it('cotiza el plan por canchas con módulo, descuento fijo y varios meses', async () => {
      prisma.business.findUnique.mockResolvedValue(
        business(
          paid({
            discountType: 'AMOUNT',
            discountValue: 20_000,
            discountReason: 'Cliente nuevo',
          }),
        ),
      );

      const quote = await service.quote('biz-1', { months: 3 });

      expect(quote).toMatchObject({
        needsPlan: false,
        currentPlanName: 'Mi Cancha · según canchas',
        courts: 1,
        months: 3,
        planMonthly: 89_000,
        salesModuleMonthly: 1_000,
        discountMonthly: 20_000,
        discountLabel: 'Descuento fijo · Cliente nuevo',
        monthlyTotal: 70_000,
        totalDue: 210_000,
      });
    });

    it('un descuento único en COP reemplaza al fijo y se resta una vez del total', async () => {
      prisma.business.findUnique.mockResolvedValue(
        business(paid({ discountType: 'AMOUNT', discountValue: 20_000 })),
      );

      const quote = await service.quote('biz-1', {
        months: 3,
        discountType: 'AMOUNT',
        discountValue: 10_000,
      });

      expect(quote).toMatchObject({
        currentMonthly: 70_000,
        discountTotal: 10_000,
        totalDue: 260_000,
      });
    });

    it('un descuento único en 0 cobra sin el fijo', async () => {
      prisma.business.findUnique.mockResolvedValue(
        business(paid({ discountType: 'PERCENT', discountValue: 10 })),
      );

      const quote = await service.quote('biz-1', {
        months: 1,
        discountType: 'PERCENT',
        discountValue: 0,
      });

      expect(quote.totalDue).toBe(90_000);
      expect(quote.discountLabel).toBeNull();
    });

    it('un descuento en porcentaje se calcula sobre plan + módulo', async () => {
      prisma.business.findUnique.mockResolvedValue(
        business(paid({ discountType: 'PERCENT', discountValue: 10 })),
      );

      const quote = await service.quote('biz-1', { months: 6 });

      expect(quote.discountMonthly).toBe(9_000);
      expect(quote.discountLabel).toBe('10 %');
      expect(quote.totalDue).toBe(81_000 * 6);
    });

    it('sin el módulo de ventas no lo suma', async () => {
      prisma.business.findUnique.mockResolvedValue(
        business(paid(), { salesModuleEnabled: false }),
      );

      const quote = await service.quote('biz-1', { months: 1 });

      expect(quote.salesModuleMonthly).toBe(0);
      expect(quote.totalDue).toBe(89_000);
    });

    it('cambiar de plan quita el descuento y usa las canchas indicadas', async () => {
      prisma.business.findUnique.mockResolvedValue(
        business(paid({ discountType: 'PERCENT', discountValue: 10 })),
      );
      prisma.plan.findUnique.mockResolvedValue(plan({ id: 'plan-2' }));

      const quote = await service.quote('biz-1', {
        months: 2,
        planId: 'plan-2',
        courts: 2,
      });

      expect(quote).toMatchObject({
        courts: 2,
        planMonthly: 160_000,
        discountMonthly: 0,
        discountLabel: null,
        totalDue: 161_000 * 2,
      });
    });

    it('en prueba o sin plan pide elegir el plan y no cobra nada', async () => {
      prisma.business.findUnique.mockResolvedValue(
        business(paid({ trialEndsAt: inDays(5) })),
      );

      const quote = await service.quote('biz-1', { months: 1 });

      expect(quote).toMatchObject({
        needsPlan: true,
        currentPlanName: null,
        planName: null,
        totalDue: 0,
      });
    });

    it('rechaza más canchas de las que trae la tabla de precios', async () => {
      prisma.business.findUnique.mockResolvedValue(business(paid()));

      await expect(
        service.quote('biz-1', { months: 1, courts: 9 }),
      ).rejects.toThrow(/no tiene precio para 9 canchas/);
    });

    it('un cliente que no existe da 404', async () => {
      prisma.business.findUnique.mockResolvedValue(null);
      await expect(service.quote('nada', { months: 1 })).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('al registrar el pago guarda el desglose de lo que tocaba pagar', async () => {
      prisma.subscriptionPayment.findFirst.mockResolvedValue(null);
      prisma.subscriptionPayment.create.mockImplementation(({ data }) =>
        Promise.resolve({
          ...data,
          id: 'p',
          business: { name: 'N' },
          createdAt: new Date(),
          paidAt: new Date(),
          periodStart: new Date(),
          periodEnd: new Date(),
        }),
      );
      prisma.business.findUnique.mockResolvedValue(
        business(
          paid({
            discountType: 'AMOUNT',
            discountValue: 20_000,
            discountReason: 'Cliente nuevo',
          }),
        ),
      );
      clients.updateSubscription.mockResolvedValue({
        nextPayment: inDays(100),
        plan: { name: 'Mi Cancha · según canchas' },
      });

      await service.registerPayment(
        'biz-1',
        {
          amount: 200_000,
          method: SubscriptionPaymentMethod.EFECTIVO,
          months: 3,
        },
        'admin-1',
      );

      expect(
        prisma.subscriptionPayment.create.mock.calls[0][0].data,
      ).toMatchObject({
        amount: 200_000,
        courts: 1,
        planMonthly: 89_000,
        salesModuleMonthly: 1_000,
        discountMonthly: 20_000,
        discountLabel: 'Descuento fijo · Cliente nuevo',
        totalDue: 210_000,
      });
    });

    it('una fecha sin hora se guarda a mediodía de Colombia', async () => {
      prisma.subscriptionPayment.findFirst.mockResolvedValue(null);
      prisma.subscriptionPayment.create.mockImplementation(({ data }) =>
        Promise.resolve({
          ...data,
          id: 'p',
          business: { name: 'N' },
          createdAt: new Date(),
          periodStart: new Date(),
          periodEnd: new Date(),
        }),
      );
      prisma.business.findUnique.mockResolvedValue(business(paid()));
      clients.updateSubscription.mockResolvedValue({
        nextPayment: inDays(40),
        plan: { name: 'Mi Cancha' },
      });

      await service.registerPayment(
        'biz-1',
        {
          amount: 1,
          method: SubscriptionPaymentMethod.EFECTIVO,
          paidAt: '2026-12-13',
        },
        'admin-1',
      );

      expect(
        prisma.subscriptionPayment.create.mock.calls[0][0].data.paidAt,
      ).toEqual(new Date('2026-12-13T17:00:00.000Z'));
    });
  });

  describe('informe de cobros', () => {
    const row = (over = {}) => ({
      id: 'p1',
      businessId: 'biz-1',
      business: { name: 'Canchas del Norte' },
      amount: 200_000,
      method: SubscriptionPaymentMethod.NEQUI,
      account: 'Nequi 300',
      reference: 'R-1',
      paidAt: new Date('2026-12-13T17:00:00Z'),
      months: 3,
      periodStart: new Date(),
      periodEnd: new Date(),
      planName: 'Mi Cancha',
      courts: 1,
      planMonthly: 89_000,
      salesModuleMonthly: 1_000,
      discountMonthly: 20_000,
      discountLabel: 'Descuento fijo',
      totalDue: 210_000,
      note: null,
      createdAt: new Date(),
      ...over,
    });

    it('genera el PDF con los filtros y totaliza por método', async () => {
      prisma.subscriptionPayment.findMany.mockResolvedValue([
        row(),
        row({
          id: 'p2',
          method: SubscriptionPaymentMethod.EFECTIVO,
          totalDue: 0,
          amount: 50_000,
        }),
      ]);

      const { filename, buffer } = await service.report({
        from: '2026-12-01',
        to: '2026-12-13',
        method: SubscriptionPaymentMethod.NEQUI,
        search: ' norte ',
      });

      expect(filename).toBe('cobros-mi-cancha-2026-12-01_2026-12-13.pdf');
      expect(buffer.subarray(0, 5).toString()).toBe('%PDF-');
      const args = prisma.subscriptionPayment.findMany.mock.calls[0][0];
      expect(args.where.method).toBe('NEQUI');
      expect(args.where.paidAt.gte).toEqual(
        new Date('2026-12-01T05:00:00.000Z'),
      );
      expect(args.where.OR).toHaveLength(3);
    });

    it('sin pagos también genera el PDF', async () => {
      prisma.subscriptionPayment.findMany.mockResolvedValue([]);
      const { filename, buffer } = await service.report({});
      expect(filename).toBe('cobros-mi-cancha-todos.pdf');
      expect(buffer.subarray(0, 5).toString()).toBe('%PDF-');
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
