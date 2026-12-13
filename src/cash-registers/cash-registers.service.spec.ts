import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  createPrismaMock,
  PrismaMock,
} from '../../test/support/prisma-mock.js';
import { BusinessesService } from '../businesses/businesses.service.js';
import { CatalogsService } from '../catalogs/catalogs.service.js';
import { EmployeesService } from '../employees/employees.service.js';
import { CashShiftCloseType } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CashRegistersService } from './cash-registers.service.js';

function shift(overrides: Record<string, unknown> = {}) {
  return {
    id: 'shift-1',
    sessionId: 'session-1',
    employeeId: 'emp-1',
    openingCash: 50_000,
    openedAt: new Date('2026-12-10T13:00:00Z'),
    closedAt: null,
    closeType: null,
    expectedCash: null,
    countedCash: null,
    difference: null,
    note: null,
    summary: null,
    employee: { name: 'Carlos' },
    session: { registerId: 'reg-1', register: { name: 'Caja 1' } },
    expenses: [],
    movements: [],
    ...overrides,
  };
}

describe('CashRegistersService', () => {
  let service: CashRegistersService;
  let prisma: PrismaMock;
  const businesses = {
    requireSalesModule: vi.fn().mockResolvedValue('biz-1'),
  };
  const catalogs = { resolvePaymentMethod: vi.fn() };
  const employees = { verifyCredentials: vi.fn() };

  beforeEach(async () => {
    prisma = createPrismaMock();
    prisma.$queryRaw.mockResolvedValue([]);
    businesses.requireSalesModule.mockClear().mockResolvedValue('biz-1');
    catalogs.resolvePaymentMethod.mockReset();
    employees.verifyCredentials
      .mockReset()
      .mockResolvedValue({ id: 'emp-1', name: 'Carlos' });
    const moduleRef = await Test.createTestingModule({
      providers: [
        CashRegistersService,
        { provide: PrismaService, useValue: prisma },
        { provide: BusinessesService, useValue: businesses },
        { provide: CatalogsService, useValue: catalogs },
        { provide: EmployeesService, useValue: employees },
      ],
    }).compile();
    service = moduleRef.get(CashRegistersService);
  });

  describe('resolveActiveRegisterId', () => {
    it('valida el registerId explícito y lo usa', async () => {
      prisma.cashRegister.findFirst.mockResolvedValue({ id: 'reg-1' });

      const id = await service.resolveActiveRegisterId('biz-1', 'reg-1');

      expect(id).toBe('reg-1');
    });

    it('rechaza un registerId explícito que no existe', async () => {
      prisma.cashRegister.findFirst.mockResolvedValue(null);

      await expect(
        service.resolveActiveRegisterId('biz-1', 'reg-x'),
      ).rejects.toThrow(NotFoundException);
    });

    it('sin cajas abiertas no asigna ninguna (caja clásica sigue igual)', async () => {
      prisma.cashRegisterSession.findMany.mockResolvedValue([]);

      const id = await service.resolveActiveRegisterId('biz-1');

      expect(id).toBeNull();
    });

    it('con una sola caja abierta la detecta sola', async () => {
      prisma.cashRegisterSession.findMany.mockResolvedValue([
        { registerId: 'reg-1' },
      ]);

      const id = await service.resolveActiveRegisterId('biz-1');

      expect(id).toBe('reg-1');
    });

    it('con varias cajas abiertas exige que se especifique', async () => {
      prisma.cashRegisterSession.findMany.mockResolvedValue([
        { registerId: 'reg-1' },
        { registerId: 'reg-2' },
      ]);

      await expect(service.resolveActiveRegisterId('biz-1')).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('openShift', () => {
    beforeEach(() => {
      prisma.cashRegister.findFirst.mockResolvedValue({
        id: 'reg-1',
        businessId: 'biz-1',
        name: 'Caja 1',
        isActive: true,
      });
    });

    it('abre una caja nueva: exige openingCash', async () => {
      prisma.cashRegisterSession.findFirst.mockResolvedValue(null);

      await expect(
        service.openShift('owner-1', {
          registerId: 'reg-1',
          documentId: '123',
          pin: '2468',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('abre una caja nueva con el efectivo indicado', async () => {
      prisma.cashRegisterSession.findFirst.mockResolvedValue(null);
      prisma.cashRegisterSession.create.mockResolvedValue({ id: 'session-1' });
      prisma.cashShift.create.mockResolvedValue(shift());

      const dto = await service.openShift('owner-1', {
        registerId: 'reg-1',
        documentId: '123',
        pin: '2468',
        openingCash: 50_000,
      });

      expect(prisma.cashShift.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            sessionId: 'session-1',
            employeeId: 'emp-1',
            openingCash: 50_000,
          }),
        }),
      );
      expect(dto.openingCash).toBe(50_000);
    });

    it('retoma una caja que alguien entregó con lo que contó al entregar', async () => {
      prisma.cashRegisterSession.findFirst.mockResolvedValue({
        id: 'session-1',
        shifts: [],
      });
      prisma.cashShift.findFirst.mockResolvedValue({ countedCash: 72_500 });
      prisma.cashShift.create.mockResolvedValue(shift({ openingCash: 72_500 }));

      const dto = await service.openShift('owner-1', {
        registerId: 'reg-1',
        documentId: '123',
        pin: '2468',
      });

      expect(prisma.cashShift.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ openingCash: 72_500 }),
        }),
      );
      expect(dto.openingCash).toBe(72_500);
    });

    it('rechaza abrir si ya hay un turno activo en esa caja', async () => {
      prisma.cashRegisterSession.findFirst.mockResolvedValue({
        id: 'session-1',
        shifts: [{ id: 'shift-1' }],
      });

      await expect(
        service.openShift('owner-1', {
          registerId: 'reg-1',
          documentId: '123',
          pin: '2468',
        }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('closeShift', () => {
    beforeEach(() => {
      prisma.cashRegister.findFirst.mockResolvedValue({
        id: 'reg-1',
        businessId: 'biz-1',
      });
    });

    it('rechaza cerrar si no hay turno activo', async () => {
      prisma.cashRegisterSession.findFirst.mockResolvedValue(null);

      await expect(
        service.closeShift('owner-1', {
          registerId: 'reg-1',
          documentId: '123',
          pin: '2468',
          countedCash: 100_000,
          closeType: CashShiftCloseType.FINAL,
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('solo el cajero que tiene el turno lo puede cerrar', async () => {
      prisma.cashRegisterSession.findFirst.mockResolvedValue({
        id: 'session-1',
      });
      prisma.cashShift.findFirst.mockResolvedValue(
        shift({ employeeId: 'otro-cajero' }),
      );

      await expect(
        service.closeShift('owner-1', {
          registerId: 'reg-1',
          documentId: '123',
          pin: '2468',
          countedCash: 100_000,
          closeType: CashShiftCloseType.FINAL,
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('cierre FINAL calcula el esperado y cierra la sesión de la caja', async () => {
      prisma.cashRegisterSession.findFirst.mockResolvedValue({
        id: 'session-1',
      });
      prisma.cashShift.findFirst.mockResolvedValue(shift());
      prisma.cashShift.updateMany.mockResolvedValue({ count: 1 });
      prisma.cashShift.findUniqueOrThrow.mockResolvedValue(
        shift({ closedAt: new Date(), closeType: CashShiftCloseType.FINAL }),
      );
      prisma.$queryRaw.mockResolvedValue([
        { code: 'EFECTIVO', name: 'Efectivo', count: 2, amount: 80_000 },
      ]);

      const dto = await service.closeShift('owner-1', {
        registerId: 'reg-1',
        documentId: '123',
        pin: '2468',
        countedCash: 130_000,
        closeType: CashShiftCloseType.FINAL,
      });

      // esperado = 50.000 base + 80.000 cobrado en efectivo = 130.000
      expect(prisma.cashShift.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            expectedCash: 130_000,
            countedCash: 130_000,
            difference: 0,
          }),
        }),
      );
      expect(prisma.cashRegisterSession.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'session-1' },
          data: expect.objectContaining({ closedAt: expect.any(Date) }),
        }),
      );
      expect(dto.closeType).toBe(CashShiftCloseType.FINAL);
    });

    it('cierre PARCIAL no cierra la sesión de la caja', async () => {
      prisma.cashRegisterSession.findFirst.mockResolvedValue({
        id: 'session-1',
      });
      prisma.cashShift.findFirst.mockResolvedValue(shift());
      prisma.cashShift.updateMany.mockResolvedValue({ count: 1 });
      prisma.cashShift.findUniqueOrThrow.mockResolvedValue(
        shift({ closedAt: new Date(), closeType: CashShiftCloseType.PARCIAL }),
      );

      await service.closeShift('owner-1', {
        registerId: 'reg-1',
        documentId: '123',
        pin: '2468',
        countedCash: 50_000,
        closeType: CashShiftCloseType.PARCIAL,
      });

      expect(prisma.cashRegisterSession.update).not.toHaveBeenCalled();
    });
  });

  describe('addExpense / addMovement', () => {
    beforeEach(() => {
      prisma.cashRegister.findFirst.mockResolvedValue({
        id: 'reg-1',
        businessId: 'biz-1',
      });
      prisma.cashRegisterSession.findFirst.mockResolvedValue({
        id: 'session-1',
      });
      prisma.cashShift.findFirst.mockResolvedValue(shift());
    });

    it('rechaza registrar un pago si la caja la tiene otro cajero', async () => {
      employees.verifyCredentials.mockResolvedValue({
        id: 'otro-cajero',
        name: 'Ana',
      });
      prisma.supplier.findFirst.mockResolvedValue({
        id: 'sup-1',
        name: 'Proveedor',
        isActive: true,
      });
      catalogs.resolvePaymentMethod.mockResolvedValue({ id: 'm-1' });

      await expect(
        service.addExpense('owner-1', {
          registerId: 'reg-1',
          documentId: '123',
          pin: '2468',
          supplierId: 'sup-1',
          amount: 10_000,
          method: 'EFECTIVO',
          concept: 'Pedido',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('registra un retiro del cajero que tiene el turno', async () => {
      prisma.cashShiftMovement.create.mockImplementation(({ data }) => ({
        id: 'mov-1',
        createdAt: new Date(),
        voidedAt: null,
        voidReason: null,
        ...data,
      }));

      const dto = await service.addMovement('owner-1', {
        registerId: 'reg-1',
        documentId: '123',
        pin: '2468',
        type: 'RETIRO' as never,
        amount: 20_000,
        reason: 'Pago domicilio',
      });

      expect(dto.amount).toBe(20_000);
      expect(prisma.cashShiftMovement.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ shiftId: 'shift-1' }),
        }),
      );
    });

    describe('recogida del administrador (sin PIN)', () => {
      beforeEach(() => {
        prisma.user.findUnique.mockResolvedValue({ displayName: 'Esteban' });
        prisma.cashShiftMovement.create.mockImplementation(({ data }) => ({
          id: 'mov-2',
          createdAt: new Date(),
          voidedAt: null,
          voidReason: null,
          ...data,
        }));
      });

      it('el retiro sin cédula ni PIN queda a nombre del administrador', async () => {
        await service.addMovement('owner-1', {
          registerId: 'reg-1',
          type: 'RETIRO' as never,
          amount: 500_000,
          reason: 'Recogida por tope',
        });

        expect(employees.verifyCredentials).not.toHaveBeenCalled();
        expect(
          prisma.cashShiftMovement.create.mock.calls[0][0].data,
        ).toMatchObject({
          shiftId: 'shift-1',
          createdByName: 'Esteban (administrador)',
        });
      });

      it('un ingreso sin PIN sí se rechaza', async () => {
        await expect(
          service.addMovement('owner-1', {
            registerId: 'reg-1',
            type: 'INGRESO' as never,
            amount: 10_000,
            reason: 'Cambio',
          }),
        ).rejects.toThrow(BadRequestException);
      });

      it('con solo uno de los dos datos del cajero se rechaza', async () => {
        await expect(
          service.addMovement('owner-1', {
            registerId: 'reg-1',
            documentId: '123',
            type: 'RETIRO' as never,
            amount: 10_000,
            reason: 'Recogida',
          }),
        ).rejects.toThrow(BadRequestException);
      });
    });
  });
});
