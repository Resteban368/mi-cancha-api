import { ConflictException, ForbiddenException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import bcrypt from 'bcryptjs';
import {
  createPrismaMock,
  PrismaMock,
} from '../../test/support/prisma-mock.js';
import { BusinessesService } from '../businesses/businesses.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { EmployeesService } from './employees.service.js';

describe('EmployeesService', () => {
  let service: EmployeesService;
  let prisma: PrismaMock;
  const businesses = {
    requireSalesModule: vi.fn().mockResolvedValue('biz-1'),
  };

  beforeEach(async () => {
    prisma = createPrismaMock();
    const moduleRef = await Test.createTestingModule({
      providers: [
        EmployeesService,
        { provide: PrismaService, useValue: prisma },
        { provide: BusinessesService, useValue: businesses },
      ],
    }).compile();
    service = moduleRef.get(EmployeesService);
  });

  describe('create', () => {
    it('guarda el PIN con bcrypt, no en texto plano', async () => {
      prisma.employee.findFirst.mockResolvedValue(null);
      prisma.employee.create.mockImplementation(({ data }) => ({
        id: 'emp-1',
        isActive: true,
        ...data,
      }));

      const employee = await service.create('owner-1', {
        name: 'Carlos Pérez',
        documentId: '1234567890',
        pin: '2468',
      });

      expect(employee).toEqual({
        id: 'emp-1',
        name: 'Carlos Pérez',
        documentId: '1234567890',
        isActive: true,
      });
      const data = prisma.employee.create.mock.calls[0][0].data;
      expect(data.pinHash).not.toBe('2468');
      expect(await bcrypt.compare('2468', data.pinHash)).toBe(true);
    });

    it('rechaza una cédula repetida en el negocio', async () => {
      prisma.employee.findFirst.mockResolvedValue({ id: 'emp-0' });

      await expect(
        service.create('owner-1', {
          name: 'Carlos Pérez',
          documentId: '1234567890',
          pin: '2468',
        }),
      ).rejects.toThrow(ConflictException);
      expect(prisma.employee.create).not.toHaveBeenCalled();
    });
  });

  describe('verifyCredentials', () => {
    it('acepta cédula + PIN correctos de un cajero activo', async () => {
      prisma.employee.findFirst.mockResolvedValue({
        id: 'emp-1',
        name: 'Carlos Pérez',
        pinHash: await bcrypt.hash('2468', 4),
      });

      const result = await service.verifyCredentials(
        'biz-1',
        '1234567890',
        '2468',
      );

      expect(result).toEqual({ id: 'emp-1', name: 'Carlos Pérez' });
    });

    it('rechaza un PIN incorrecto', async () => {
      prisma.employee.findFirst.mockResolvedValue({
        id: 'emp-1',
        name: 'Carlos Pérez',
        pinHash: await bcrypt.hash('2468', 4),
      });

      await expect(
        service.verifyCredentials('biz-1', '1234567890', '0000'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rechaza una cédula que no existe (o está inactiva)', async () => {
      prisma.employee.findFirst.mockResolvedValue(null);

      await expect(
        service.verifyCredentials('biz-1', '0000000000', '2468'),
      ).rejects.toThrow(ForbiddenException);
    });
  });
});
