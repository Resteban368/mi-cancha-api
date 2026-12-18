import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import bcrypt from 'bcryptjs';
import { vi } from 'vitest';
import {
  createPrismaMock,
  PrismaMock,
} from '../../test/support/prisma-mock.js';
import { UserRole } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { FileStorage } from '../storage/file-storage.js';
import {
  ClientsService,
  addMonths,
  discountDataOf,
  periodFor,
} from './clients.service.js';

const dto = {
  fullName: 'Marcela Ruiz',
  email: 'Marcela@Norte.co',
  password: 'secreta123',
  businessName: 'Canchas del Norte',
  address: 'Calle 1',
  neighborhood: 'La Floresta',
  cityId: 'city-1',
  planId: 'plan-1',
};

const storedClient = {
  id: 'biz-1',
  name: dto.businessName,
  address: dto.address,
  neighborhood: dto.neighborhood,
  city: {
    id: 'city-1',
    name: 'Medellín',
    department: { id: 'dep-1', name: 'Antioquia' },
  },
  createdAt: new Date(),
  owner: {
    id: 'u1',
    displayName: dto.fullName,
    email: 'marcela@norte.co',
    phone: null,
  },
  subscription: {
    isActive: true,
    nextPayment: new Date(),
    plan: { id: 'plan-1', name: 'Básico', monthlyPrice: 89_000 },
  },
  _count: { courts: 0 },
};

describe('ClientsService', () => {
  let service: ClientsService;
  let prisma: PrismaMock;
  let storage: { delete: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    prisma = createPrismaMock();
    storage = { delete: vi.fn().mockResolvedValue(undefined) };
    const moduleRef = await Test.createTestingModule({
      providers: [
        ClientsService,
        { provide: PrismaService, useValue: prisma },
        { provide: FileStorage, useValue: storage },
        {
          provide: ConfigService,
          useValue: new ConfigService({ PUBLIC_API_URL: 'https://api.test' }),
        },
      ],
    }).compile();
    service = moduleRef.get(ClientsService);
  });

  it('crea usuario de negocio, negocio y suscripción en una sola operación', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.plan.findUnique.mockResolvedValue({
      id: 'plan-1',
      monthlyPrice: 89_000,
    });
    prisma.business.create.mockResolvedValue(storedClient);
    prisma.city.count.mockResolvedValue(1);

    const result = await service.create(dto);

    const { data } = prisma.business.create.mock.calls[0][0];
    expect(data.owner.create).toMatchObject({
      email: 'marcela@norte.co',
      role: UserRole.ADMIN_NEGOCIO,
    });
    expect(
      await bcrypt.compare('secreta123', data.owner.create.passwordHash),
    ).toBe(true);
    expect(data.subscription.create).toMatchObject({
      planId: 'plan-1',
      autoBilling: true,
    });
    expect(data.city).toEqual({ connect: { id: 'city-1' } });
    expect(result.city).toEqual({
      id: 'city-1',
      name: 'Medellín',
      department: { id: 'dep-1', name: 'Antioquia' },
    });
    expect(result.plan?.name).toBe('Básico');
  });

  it('rechaza una ciudad que no está en el catálogo de Colombia', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.plan.findUnique.mockResolvedValue({ id: 'plan-1' });
    prisma.city.count.mockResolvedValue(0);
    await expect(service.create(dto)).rejects.toThrow(BadRequestException);
    expect(prisma.business.create).not.toHaveBeenCalled();
  });

  it('rechaza un email ya registrado', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'u0' });
    prisma.plan.findUnique.mockResolvedValue({ id: 'plan-1' });
    await expect(service.create(dto)).rejects.toThrow(ConflictException);
  });

  it('rechaza un plan inexistente', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.plan.findUnique.mockResolvedValue(null);
    await expect(service.create(dto)).rejects.toThrow(NotFoundException);
  });

  it('suspende la suscripción de un cliente', async () => {
    prisma.business.findUnique.mockResolvedValue({
      id: 'biz-1',
      subscription: { id: 's1' },
    });
    prisma.business.findUniqueOrThrow.mockResolvedValue({
      ...storedClient,
      subscription: { ...storedClient.subscription, isActive: false },
    });

    const result = await service.updateSubscription('biz-1', {
      isActive: false,
    });

    expect(prisma.subscription.update).toHaveBeenCalledWith({
      where: { businessId: 'biz-1' },
      data: { planId: undefined, isActive: false },
    });
    expect(result.subscriptionActive).toBe(false);
  });

  it('pide un plan para un cliente que no tiene suscripción', async () => {
    prisma.business.findUnique.mockResolvedValue({
      id: 'biz-1',
      subscription: null,
    });
    await expect(
      service.updateSubscription('biz-1', { isActive: true }),
    ).rejects.toThrow(ConflictException);
  });

  describe('plan por canchas', () => {
    const mainPlan = {
      id: 'plan-main',
      name: 'Mi Cancha',
      monthlyPrice: 79_000,
      courtLimit: 20,
      pricedByCourts: true,
      courtPrices: [79_000, 98_000, 117_000],
    };
    const updatedClient = {
      ...storedClient,
      subscription: {
        ...storedClient.subscription,
        courts: 3,
        plan: mainPlan,
      },
    };

    it('al asignarlo contrata por defecto las canchas activas', async () => {
      prisma.business.findUnique.mockResolvedValue({
        id: 'biz-1',
        subscription: { courts: null, plan: { pricedByCourts: false } },
        _count: { courts: 4 },
      });
      prisma.plan.findUnique.mockResolvedValue(mainPlan);
      prisma.business.findUniqueOrThrow.mockResolvedValue(updatedClient);

      await service.updateSubscription('biz-1', { planId: 'plan-main' });

      expect(prisma.subscription.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ planId: 'plan-main', courts: 4 }),
        }),
      );
    });

    it('devuelve el precio y el límite de las canchas contratadas', async () => {
      prisma.business.findUnique.mockResolvedValue({
        id: 'biz-1',
        subscription: { courts: 2, plan: mainPlan },
        _count: { courts: 2 },
      });
      prisma.business.findUniqueOrThrow.mockResolvedValue(updatedClient);

      const result = await service.updateSubscription('biz-1', { courts: 3 });

      expect(result.plan).toMatchObject({
        monthlyPrice: 117_000,
        courtLimit: 3,
      });
    });

    it('rechaza indicar canchas en otro plan', async () => {
      prisma.business.findUnique.mockResolvedValue({
        id: 'biz-1',
        subscription: {
          courts: null,
          plan: { name: 'Prueba', pricedByCourts: false },
        },
        _count: { courts: 1 },
      });
      await expect(
        service.updateSubscription('biz-1', { courts: 3 }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('meses contratados', () => {
    const NOW = new Date('2026-12-13T12:00:00Z');
    const basic = { id: 'plan-1', name: 'Básico', monthlyPrice: 89_000 };

    it('addMonths suma meses de calendario y no se pasa del fin de mes', () => {
      expect(addMonths(new Date('2026-12-13T12:00:00Z'), 3)).toEqual(
        new Date('2027-03-13T12:00:00Z'),
      );
      expect(addMonths(new Date('2026-01-31T12:00:00Z'), 1)).toEqual(
        new Date('2026-02-28T12:00:00Z'),
      );
      expect(addMonths(new Date('2026-11-30T12:00:00Z'), 3)).toEqual(
        new Date('2027-02-28T12:00:00Z'),
      );
      expect(addMonths(new Date('2026-12-13T12:00:00Z'), 12)).toEqual(
        new Date('2027-12-13T12:00:00Z'),
      );
    });

    describe('periodFor', () => {
      it('plan de pago: por defecto 1 mes desde hoy', () => {
        expect(periodFor('Básico', undefined, undefined, NOW)).toEqual({
          nextPayment: new Date('2027-01-13T12:00:00Z'),
          trialEndsAt: null,
          months: 1,
          expiryNoticeAt: null,
        });
      });

      it('suma desde el vencimiento si aún está vigente', () => {
        const ends = new Date('2026-12-20T12:00:00Z');
        expect(periodFor('Básico', 3, ends, NOW).nextPayment).toEqual(
          new Date('2027-03-20T12:00:00Z'),
        );
      });

      it('si ya venció suma desde hoy, no desde la fecha vieja', () => {
        const ended = new Date('2026-11-01T12:00:00Z');
        expect(periodFor('Básico', 3, ended, NOW).nextPayment).toEqual(
          new Date('2027-03-13T12:00:00Z'),
        );
      });

      it('la prueba son 15 días y no lleva meses', () => {
        const trial = periodFor('Prueba', 6, undefined, NOW);
        expect(trial.months).toBeNull();
        expect(trial.trialEndsAt).toEqual(new Date('2026-12-28T12:00:00Z'));
        expect(trial.nextPayment).toEqual(trial.trialEndsAt);
      });
    });

    it('asignar un plan de pago guarda los meses y limpia el aviso', async () => {
      prisma.business.findUnique.mockResolvedValue({
        id: 'biz-1',
        subscription: {
          planId: 'plan-trial',
          trialEndsAt: new Date('2026-12-01'),
          plan: { name: 'Prueba' },
        },
        _count: { courts: 1 },
      });
      prisma.plan.findUnique.mockResolvedValue({
        ...basic,
        pricedByCourts: false,
      });
      prisma.business.findUniqueOrThrow.mockResolvedValue(storedClient);

      await service.updateSubscription('biz-1', {
        planId: 'plan-1',
        months: 6,
      });

      const { data } = prisma.subscription.update.mock.calls[0][0];
      expect(data).toMatchObject({
        planId: 'plan-1',
        months: 6,
        trialEndsAt: null,
        expiryNoticeAt: null,
      });
      const expected = addMonths(new Date(), 6).getTime();
      expect(Math.abs(data.nextPayment.getTime() - expected)).toBeLessThan(
        5000,
      );
    });

    it('renovar sin planId suma los meses al vencimiento vigente', async () => {
      const ends = new Date(Date.now() + 10 * 86_400_000);
      prisma.business.findUnique.mockResolvedValue({
        id: 'biz-1',
        subscription: {
          planId: 'plan-1',
          trialEndsAt: null,
          nextPayment: ends,
          plan: basic,
        },
        _count: { courts: 1 },
      });
      prisma.business.findUniqueOrThrow.mockResolvedValue(storedClient);

      await service.updateSubscription('biz-1', { months: 2 });

      const { data } = prisma.subscription.update.mock.calls[0][0];
      expect(data.nextPayment).toEqual(addMonths(ends, 2));
      expect(data).toMatchObject({ months: 2, expiryNoticeAt: null });
    });

    it('volver a asignar el mismo plan también renueva desde el vencimiento', async () => {
      const ends = new Date(Date.now() + 10 * 86_400_000);
      prisma.business.findUnique.mockResolvedValue({
        id: 'biz-1',
        subscription: {
          planId: 'plan-1',
          trialEndsAt: null,
          nextPayment: ends,
          plan: basic,
        },
        _count: { courts: 1 },
      });
      prisma.plan.findUnique.mockResolvedValue({
        ...basic,
        pricedByCourts: false,
      });
      prisma.business.findUniqueOrThrow.mockResolvedValue(storedClient);

      await service.updateSubscription('biz-1', {
        planId: 'plan-1',
        months: 1,
      });

      expect(
        prisma.subscription.update.mock.calls[0][0].data.nextPayment,
      ).toEqual(addMonths(ends, 1));
    });

    it('renovar un plan ya vencido cuenta desde hoy', async () => {
      prisma.business.findUnique.mockResolvedValue({
        id: 'biz-1',
        subscription: {
          planId: 'plan-1',
          trialEndsAt: null,
          nextPayment: new Date('2026-01-01'),
          plan: basic,
        },
        _count: { courts: 1 },
      });
      prisma.business.findUniqueOrThrow.mockResolvedValue(storedClient);

      await service.updateSubscription('biz-1', { months: 1 });

      const { data } = prisma.subscription.update.mock.calls[0][0];
      const expected = addMonths(new Date(), 1).getTime();
      expect(Math.abs(data.nextPayment.getTime() - expected)).toBeLessThan(
        5000,
      );
    });

    it('no se pueden contratar meses en la prueba ni sin plan', async () => {
      prisma.business.findUnique.mockResolvedValueOnce({
        id: 'biz-1',
        subscription: {
          trialEndsAt: new Date(Date.now() + 86_400_000),
          plan: { name: 'Prueba' },
        },
        _count: { courts: 1 },
      });
      await expect(
        service.updateSubscription('biz-1', { months: 3 }),
      ).rejects.toThrow(ConflictException);

      prisma.business.findUnique.mockResolvedValueOnce({
        id: 'biz-1',
        subscription: null,
        _count: { courts: 1 },
      });
      await expect(
        service.updateSubscription('biz-1', { months: 3 }),
      ).rejects.toThrow(ConflictException);
    });

    it('un cliente nuevo con plan de pago nace con los meses indicados', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.plan.findUnique.mockResolvedValue({
        ...basic,
        pricedByCourts: false,
      });
      prisma.business.create.mockResolvedValue(storedClient);
      prisma.city.count.mockResolvedValue(1);

      await service.create({ ...dto, months: 12 });

      const created =
        prisma.business.create.mock.calls[0][0].data.subscription.create;
      expect(created).toMatchObject({ months: 12 });
    });
  });

  describe('assignCustomPlan', () => {
    it('crea un plan a medida la primera vez', async () => {
      prisma.business.findUnique
        .mockResolvedValueOnce({
          name: 'Canchas del Norte',
          subscription: null,
        })
        .mockResolvedValueOnce({
          id: 'biz-1',
          subscription: null,
          _count: { courts: 2 },
        });
      prisma.plan.create.mockResolvedValue({ id: 'plan-custom-1' });
      prisma.plan.findUnique.mockResolvedValue({
        id: 'plan-custom-1',
        name: 'Personalizado: Canchas del Norte #biz-1',
        pricedByCourts: false,
        monthlyPrice: 350_000,
        courtLimit: 20,
      });
      prisma.business.findUniqueOrThrow.mockResolvedValue(storedClient);

      await service.assignCustomPlan('biz-1', {
        courtLimit: 20,
        monthlyPrice: 350_000,
      });

      expect(prisma.plan.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            isCustom: true,
            pricedByCourts: false,
            monthlyPrice: 350_000,
            courtLimit: 20,
          }),
        }),
      );
      expect(prisma.plan.update).not.toHaveBeenCalled();
      expect(prisma.subscription.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ planId: 'plan-custom-1' }),
        }),
      );
    });

    it('si ya tenía uno personalizado, actualiza ese mismo plan en vez de crear otro', async () => {
      prisma.business.findUnique
        .mockResolvedValueOnce({
          name: 'Canchas del Norte',
          subscription: { plan: { id: 'plan-custom-1', isCustom: true } },
        })
        .mockResolvedValueOnce({
          id: 'biz-1',
          subscription: {
            courts: null,
            plan: { id: 'plan-custom-1', pricedByCourts: false },
          },
          _count: { courts: 2 },
        });
      prisma.plan.update.mockResolvedValue({ id: 'plan-custom-1' });
      prisma.plan.findUnique.mockResolvedValue({
        id: 'plan-custom-1',
        name: 'Personalizado: Canchas del Norte #biz-1',
        pricedByCourts: false,
        monthlyPrice: 400_000,
        courtLimit: 25,
      });
      prisma.business.findUniqueOrThrow.mockResolvedValue(storedClient);

      await service.assignCustomPlan('biz-1', {
        courtLimit: 25,
        monthlyPrice: 400_000,
      });

      expect(prisma.plan.create).not.toHaveBeenCalled();
      expect(prisma.plan.update).toHaveBeenCalledWith({
        where: { id: 'plan-custom-1' },
        data: { monthlyPrice: 400_000, courtLimit: 25 },
      });
      expect(prisma.subscription.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ planId: 'plan-custom-1' }),
        }),
      );
    });

    it('lanza 404 si el cliente no existe', async () => {
      prisma.business.findUnique.mockResolvedValueOnce(null);
      await expect(
        service.assignCustomPlan('biz-x', { courtLimit: 1, monthlyPrice: 0 }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('findOne', () => {
    const now = new Date('2026-10-14T12:00:00Z');

    it('lanza 404 si el cliente no existe', async () => {
      prisma.business.findUnique.mockResolvedValue(null);
      await expect(service.findOne('biz-x', now)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('arma la ficha con foto, plan, canchas y actividad', async () => {
      prisma.business.findUnique.mockResolvedValue({
        ...storedClient,
        description: 'Sintética',
        updatedAt: now,
        owner: { ...storedClient.owner, verified: true, createdAt: now },
        amenities: [{ code: 'WIFI', name: 'WiFi' }],
        profileImages: [{ id: 'img-1' }],
        subscription: {
          since: now,
          nextPayment: now,
          isActive: true,
          autoBilling: true,
          plan: {
            id: 'plan-1',
            name: 'Básico',
            monthlyPrice: 89_000,
            courtLimit: 3,
          },
        },
        courts: [
          {
            id: 'c1',
            name: 'Cancha 1',
            sport: 'FUTBOL',
            isCovered: false,
            currency: 'COP',
            basePricePerHour: 90_000,
            isActive: true,
            photos: [{ slot: 'MAIN' }],
          },
        ],
      });
      prisma.reservation.count
        .mockResolvedValueOnce(12)
        .mockResolvedValueOnce(5)
        .mockResolvedValueOnce(2);
      prisma.payment.aggregate.mockResolvedValue({ _sum: { amount: 180_000 } });
      prisma.payment.count.mockResolvedValue(1);
      prisma.reservation.findMany.mockResolvedValue([
        {
          id: 'r1',
          start: now,
          end: now,
          court: { name: 'Cancha 1', currency: 'COP' },
          customerName: 'Camilo',
          totalPrice: 90_000,
          status: 'CONFIRMED',
          source: 'WEB',
        },
      ]);
      prisma.payment.findMany.mockResolvedValue([
        {
          id: 'p1',
          receivedAt: now,
          customerName: 'Camilo',
          amount: 90_000,
          method: { name: 'Nequi' },
          concept: 'TOTAL',
          status: 'APPROVED',
        },
      ]);

      const detail = await service.findOne('biz-1', now);

      expect(detail.imageUrl).toBe(
        'https://api.test/api/v1/images/business-profile/img-1',
      );
      expect(detail.subscription?.plan.courtLimit).toBe(3);
      expect(detail.stats).toEqual({
        reservationsTotal: 12,
        reservationsLast30Days: 5,
        upcomingReservations: 2,
        approvedRevenueLast30Days: 180_000,
        pendingPayments: 1,
      });
      expect(detail.recentReservations[0].courtName).toBe('Cancha 1');
      // Quién la hizo: el jugador (WEB) o el negocio (BUSINESS).
      expect(detail.recentReservations[0].source).toBe('WEB');
      expect(detail.recentPayments[0].method).toBe('Nequi');
      expect(detail.courts[0]).toMatchObject({
        basePricePerHour: 90_000,
        isComplete: true,
      });
    });
  });

  describe('update', () => {
    it('actualiza datos y coordenadas del cliente', async () => {
      prisma.business.count.mockResolvedValue(1);
      prisma.business.update.mockResolvedValue({ id: 'biz-1' });
      vi.spyOn(service, 'findOne').mockResolvedValue({ id: 'biz-1' } as any);

      const result = await service.update('biz-1', {
        name: 'Nuevo Nombre',
        address: 'Calle 100 # 15-20',
        neighborhood: 'Chicó',
        latitude: 4.6789,
        longitude: -74.0567,
      });

      expect(prisma.business.update).toHaveBeenCalledWith({
        where: { id: 'biz-1' },
        data: {
          name: 'Nuevo Nombre',
          address: 'Calle 100 # 15-20',
          neighborhood: 'Chicó',
          latitude: 4.6789,
          longitude: -74.0567,
        },
      });
      expect(result.id).toBe('biz-1');
    });

    it('falla si se envía latitud sin longitud', async () => {
      prisma.business.count.mockResolvedValue(1);
      await expect(
        service.update('biz-1', { latitude: 4.6789, longitude: null }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('updateOwner', () => {
    beforeEach(() => {
      prisma.business.findUnique.mockResolvedValue({ ownerId: 'owner-1' });
      vi.spyOn(service, 'findOne').mockResolvedValue({ id: 'biz-1' } as any);
    });

    it('edita nombre, correo (en minúsculas) y celular', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.user.findFirst.mockResolvedValue(null);
      await service.updateOwner('biz-1', {
        fullName: 'Ana Pérez',
        email: 'ANA@Golazo.co',
        phone: ' 3001234567 ',
      });
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'owner-1' },
        data: {
          displayName: 'Ana Pérez',
          email: 'ana@golazo.co',
          phone: '3001234567',
        },
      });
    });

    it('rechaza un correo que ya usa otra cuenta', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'otro' });
      await expect(
        service.updateOwner('biz-1', { email: 'dup@golazo.co' }),
      ).rejects.toThrow(ConflictException);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('permite dejar el mismo correo de siempre', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'owner-1' });
      await service.updateOwner('biz-1', { email: 'mismo@golazo.co' });
      expect(prisma.user.update).toHaveBeenCalled();
    });

    it('rechaza un celular que ya usa otro responsable', async () => {
      prisma.user.findFirst.mockResolvedValue({ id: 'otro' });
      await expect(
        service.updateOwner('biz-1', { phone: '3001234567' }),
      ).rejects.toThrow(ConflictException);
    });

    it('lanza 404 si el cliente no existe', async () => {
      prisma.business.findUnique.mockResolvedValue(null);
      await expect(
        service.updateOwner('x', { fullName: 'Ana' }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('wipeData', () => {
    const wiped = [
      'slotHold',
      'couponPayment',
      'coupon',
      'refund',
      'payment',
      'sale',
      'stockMovement',
      'product',
      'cashExpense',
      'cashMovement',
      'cashSession',
      'supplier',
      'reservation',
      'reservationGroup',
      'customer',
    ] as const;
    const stored = (imagePath: string | null = null) => ({
      id: 'biz-1',
      name: 'Canchas del Norte',
      coupons: [{ imagePath }],
    });

    beforeEach(() => {
      prisma.business.findUnique.mockResolvedValue(stored());
      prisma.business.count.mockResolvedValue(1);
      for (const model of [
        'reservation',
        'payment',
        'refund',
        'sale',
        'product',
        'stockMovement',
        'supplier',
        'cashSession',
        'coupon',
        'couponCard',
        'customer',
      ] as const) {
        prisma[model].count.mockResolvedValue(2);
      }
    });

    it('borra toda la operación del negocio y solo la de ese negocio', async () => {
      const counts = await service.wipeData('biz-1', 'Canchas del Norte');
      for (const model of wiped) {
        expect(prisma[model].deleteMany).toHaveBeenCalledWith({
          where: { businessId: 'biz-1' },
        });
      }
      expect(counts.reservations).toBe(2);
    });

    it('conserva el negocio, sus canchas, la cuenta y el plan', async () => {
      await service.wipeData('biz-1', 'Canchas del Norte');
      expect(prisma.business.delete).not.toHaveBeenCalled();
      expect(prisma.court.deleteMany).not.toHaveBeenCalled();
      expect(prisma.user.delete).not.toHaveBeenCalled();
      expect(prisma.user.deleteMany).not.toHaveBeenCalled();
      expect(prisma.subscription.deleteMany).not.toHaveBeenCalled();
    });

    it('acepta el nombre sin distinguir mayúsculas ni espacios', async () => {
      await service.wipeData('biz-1', '  canchas del norte ');
      expect(prisma.customer.deleteMany).toHaveBeenCalled();
    });

    it('no borra nada si el nombre no coincide', async () => {
      await expect(service.wipeData('biz-1', 'Otro')).rejects.toThrow(
        BadRequestException,
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.reservation.deleteMany).not.toHaveBeenCalled();
    });

    it('falla si el cliente no existe', async () => {
      prisma.business.findUnique.mockResolvedValue(null);
      await expect(service.wipeData('nada', 'x')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('si falla la base, no borra las imágenes de los cupones', async () => {
      prisma.business.findUnique.mockResolvedValue(stored('coupons/a.png'));
      prisma.$transaction.mockRejectedValueOnce(new Error('db'));
      await expect(
        service.wipeData('biz-1', 'Canchas del Norte'),
      ).rejects.toThrow('db');
      expect(storage.delete).not.toHaveBeenCalled();
    });

    it('borra las imágenes de los cupones al terminar', async () => {
      prisma.business.findUnique.mockResolvedValue(stored('coupons/a.png'));
      await service.wipeData('biz-1', 'Canchas del Norte');
      expect(storage.delete).toHaveBeenCalledWith('coupons/a.png');
    });
  });

  describe('remove', () => {
    const stored = {
      ownerId: 'owner-1',
      owner: { role: UserRole.ADMIN_NEGOCIO },
      profileImages: [{ storagePath: 'biz/cover.jpg' }],
      courts: [{ photos: [{ storagePath: 'courts/c1/main.jpg' }] }],
    };

    it('borra reservas y la cuenta del responsable, y luego las fotos', async () => {
      prisma.business.findUnique.mockResolvedValue(stored);
      await service.remove('biz-1');
      expect(prisma.reservation.deleteMany).toHaveBeenCalledWith({
        where: { businessId: 'biz-1' },
      });
      expect(prisma.user.delete).toHaveBeenCalledWith({
        where: { id: 'owner-1' },
      });
      expect(storage.delete).toHaveBeenCalledWith('biz/cover.jpg');
      expect(storage.delete).toHaveBeenCalledWith('courts/c1/main.jpg');
    });

    it('si falla borrar una foto, igual elimina el cliente', async () => {
      prisma.business.findUnique.mockResolvedValue(stored);
      storage.delete.mockRejectedValue(new Error('koofr caído'));
      await expect(service.remove('biz-1')).resolves.toBeUndefined();
    });

    it('no elimina cuentas que no son de negocio', async () => {
      prisma.business.findUnique.mockResolvedValue({
        ...stored,
        owner: { role: UserRole.SUPER_ADMIN },
      });
      await expect(service.remove('biz-1')).rejects.toThrow(ConflictException);
      expect(prisma.user.delete).not.toHaveBeenCalled();
    });

    it('lanza 404 si el cliente no existe', async () => {
      prisma.business.findUnique.mockResolvedValue(null);
      await expect(service.remove('x')).rejects.toThrow(NotFoundException);
    });
  });

  describe('updateModules', () => {
    beforeEach(() => {
      vi.spyOn(service, 'requireClient').mockResolvedValue();
      vi.spyOn(service, 'findOne').mockResolvedValue({ id: 'biz-1' } as any);
    });

    it('activar guarda la fecha de activación', async () => {
      prisma.business.findUniqueOrThrow.mockResolvedValue({
        salesModuleEnabled: false,
      });
      await service.updateModules('biz-1', { sales: true });
      const { data } = prisma.business.update.mock.calls[0][0];
      expect(data.salesModuleEnabled).toBe(true);
      expect(data.salesModuleEnabledAt).toBeInstanceOf(Date);
    });

    it('desactivar borra la fecha', async () => {
      prisma.business.findUniqueOrThrow.mockResolvedValue({
        salesModuleEnabled: true,
      });
      await service.updateModules('biz-1', { sales: false });
      expect(prisma.business.update.mock.calls[0][0].data).toEqual({
        salesModuleEnabled: false,
        salesModuleEnabledAt: null,
      });
    });

    it('si no cambia, no toca la fecha', async () => {
      prisma.business.findUniqueOrThrow.mockResolvedValue({
        salesModuleEnabled: true,
      });
      await service.updateModules('biz-1', { sales: true });
      expect(prisma.business.update).not.toHaveBeenCalled();
    });
  });

  it('requireClient lanza 404 si el negocio no existe', async () => {
    prisma.business.count.mockResolvedValue(0);
    await expect(service.requireClient('biz-x')).rejects.toThrow(
      NotFoundException,
    );
    prisma.business.count.mockResolvedValue(1);
    await expect(service.requireClient('biz-1')).resolves.toBeUndefined();
  });

  describe('descuento de la suscripción', () => {
    const current = {
      planId: 'plan-1',
      trialEndsAt: null,
      nextPayment: new Date('2099-01-01'),
      plan: { id: 'plan-1', name: 'Básico', monthlyPrice: 89_000 },
    };

    it('discountDataOf: sin mención no toca el descuento', () => {
      expect(discountDataOf({}, false)).toBeUndefined();
    });

    it('discountDataOf: al cambiar de plan lo borra', () => {
      expect(discountDataOf({}, true)).toEqual({
        discountType: null,
        discountValue: null,
        discountReason: null,
      });
    });

    it('discountDataOf: fija tipo, valor y motivo (recortado)', () => {
      expect(
        discountDataOf(
          {
            discountType: 'PERCENT',
            discountValue: 15,
            discountReason: '  Cliente fundador ',
          },
          true,
        ),
      ).toEqual({
        discountType: 'PERCENT',
        discountValue: 15,
        discountReason: 'Cliente fundador',
      });
    });

    it('discountDataOf: null lo quita y valida los datos', () => {
      expect(discountDataOf({ discountType: null }, false)).toEqual({
        discountType: null,
        discountValue: null,
        discountReason: null,
      });
      expect(() => discountDataOf({ discountType: 'AMOUNT' }, false)).toThrow(
        BadRequestException,
      );
      expect(() => discountDataOf({ discountValue: 5 }, false)).toThrow(
        BadRequestException,
      );
      expect(() =>
        discountDataOf({ discountType: 'PERCENT', discountValue: 101 }, false),
      ).toThrow(BadRequestException);
    });

    it('guarda el descuento y el total del cliente lo refleja', async () => {
      prisma.business.findUnique.mockResolvedValue({
        id: 'biz-1',
        subscription: current,
        _count: { courts: 1 },
      });
      prisma.business.findUniqueOrThrow.mockResolvedValue({
        ...storedClient,
        subscription: {
          ...storedClient.subscription,
          discountType: 'PERCENT',
          discountValue: 10,
        },
      });

      const result = await service.updateSubscription('biz-1', {
        discountType: 'PERCENT',
        discountValue: 10,
        discountReason: 'Fundador',
      });

      expect(prisma.subscription.update.mock.calls[0][0].data).toMatchObject({
        discountType: 'PERCENT',
        discountValue: 10,
        discountReason: 'Fundador',
      });
      expect(result.discountAmount).toBe(8_900);
      expect(result.totalMonthlyPrice).toBe(80_100);
    });

    it('cambiar de plan borra el descuento; renovar el mismo lo conserva', async () => {
      prisma.business.findUnique.mockResolvedValue({
        id: 'biz-1',
        subscription: current,
        _count: { courts: 1 },
      });
      prisma.plan.findUnique.mockResolvedValue({
        id: 'plan-2',
        name: 'Pro',
        monthlyPrice: 120_000,
        pricedByCourts: false,
      });
      prisma.business.findUniqueOrThrow.mockResolvedValue(storedClient);

      await service.updateSubscription('biz-1', { planId: 'plan-2' });
      expect(prisma.subscription.update.mock.calls[0][0].data).toMatchObject({
        discountType: null,
        discountValue: null,
      });

      prisma.subscription.update.mockClear();
      prisma.plan.findUnique.mockResolvedValue({
        id: 'plan-1',
        name: 'Básico',
        monthlyPrice: 89_000,
        pricedByCourts: false,
      });
      await service.updateSubscription('biz-1', {
        planId: 'plan-1',
        months: 1,
      });
      expect(
        prisma.subscription.update.mock.calls[0][0].data,
      ).not.toHaveProperty('discountType');
    });
  });
});
