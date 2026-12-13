import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  createPrismaMock,
  PrismaMock,
} from '../../test/support/prisma-mock.js';
import { Sport } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CatalogsService } from './catalogs.service.js';

describe('CatalogsService', () => {
  let service: CatalogsService;
  let prisma: PrismaMock;

  beforeEach(async () => {
    prisma = createPrismaMock();
    const moduleRef = await Test.createTestingModule({
      providers: [
        CatalogsService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    service = moduleRef.get(CatalogsService);
  });

  describe('resolveAmenityIds', () => {
    it('devuelve los ids de códigos activos', async () => {
      prisma.amenity.findMany.mockResolvedValue([
        { id: 'a1', code: 'WIFI' },
        { id: 'a2', code: 'PARQUEADERO' },
      ]);
      await expect(
        service.resolveAmenityIds(['WIFI', 'PARQUEADERO']),
      ).resolves.toEqual(['a1', 'a2']);
      expect(prisma.amenity.findMany.mock.calls[0][0].where).toEqual({
        code: { in: ['WIFI', 'PARQUEADERO'] },
        active: true,
      });
    });

    it('rechaza códigos inexistentes o inactivos indicando cuáles', async () => {
      prisma.amenity.findMany.mockResolvedValue([{ id: 'a1', code: 'WIFI' }]);
      await expect(
        service.resolveAmenityIds(['WIFI', 'PISCINA']),
      ).rejects.toThrow('Servicios no válidos: PISCINA');
    });

    it('no consulta la BD si no hay códigos', async () => {
      await expect(service.resolveAmenityIds([])).resolves.toEqual([]);
      expect(prisma.amenity.findMany).not.toHaveBeenCalled();
    });
  });

  it('rechaza un método de pago desactivado', async () => {
    prisma.paymentMethod.findUnique.mockResolvedValue({
      id: 'm1',
      code: 'NEQUI',
      active: false,
    });
    await expect(service.resolvePaymentMethod('NEQUI')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('no permite crear un código repetido', async () => {
    prisma.amenity.findUnique.mockResolvedValue({ id: 'a1', code: 'WIFI' });
    await expect(
      service.createAmenity({ code: 'WIFI', name: 'WiFi' }),
    ).rejects.toThrow(ConflictException);
    expect(prisma.amenity.create).not.toHaveBeenCalled();
  });

  it('ubica un servicio nuevo al final si no se indica el orden', async () => {
    prisma.amenity.findUnique.mockResolvedValue(null);
    prisma.amenity.findFirst.mockResolvedValue({ sortOrder: 7 });
    prisma.amenity.create.mockImplementation(({ data }) => ({
      id: 'a9',
      active: true,
      ...data,
    }));
    const result = await service.createAmenity({
      code: 'DUCHAS',
      name: 'Duchas',
    });
    expect(result.sortOrder).toBe(8);
  });

  describe('resolveCourtSurfaceId', () => {
    const surface = {
      id: 's1',
      code: 'GRAMA_SINTETICA',
      name: 'Grama sintética',
      sports: [Sport.FUTBOL, Sport.PADEL],
      active: true,
    };

    it('devuelve el id si aplica al deporte', async () => {
      prisma.courtSurface.findUnique.mockResolvedValue(surface);
      await expect(
        service.resolveCourtSurfaceId('GRAMA_SINTETICA', Sport.PADEL),
      ).resolves.toBe('s1');
    });

    it('sin deportes aplica a todos', async () => {
      prisma.courtSurface.findUnique.mockResolvedValue({
        ...surface,
        sports: [],
      });
      await expect(
        service.resolveCourtSurfaceId('CEMENTO', Sport.VOLEIBOL),
      ).resolves.toBe('s1');
    });

    it('rechaza una superficie que no aplica al deporte', async () => {
      prisma.courtSurface.findUnique.mockResolvedValue(surface);
      await expect(
        service.resolveCourtSurfaceId('GRAMA_SINTETICA', Sport.BALONCESTO),
      ).rejects.toThrow(
        'La superficie Grama sintética no aplica a este deporte',
      );
    });

    it('rechaza códigos inexistentes o inactivos, salvo la que ya tiene la cancha', async () => {
      prisma.courtSurface.findUnique.mockResolvedValue(null);
      await expect(
        service.resolveCourtSurfaceId('PISCINA', Sport.FUTBOL),
      ).rejects.toThrow('Superficie no válida: PISCINA');

      prisma.courtSurface.findUnique.mockResolvedValue({
        ...surface,
        active: false,
      });
      await expect(
        service.resolveCourtSurfaceId('GRAMA_SINTETICA', Sport.FUTBOL),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.resolveCourtSurfaceId('GRAMA_SINTETICA', Sport.FUTBOL, 's1'),
      ).resolves.toBe('s1');
    });
  });

  it('incluye las superficies activas en los catálogos de la app', async () => {
    prisma.amenity.findMany.mockResolvedValue([]);
    prisma.paymentMethod.findMany.mockResolvedValue([]);
    prisma.presentationUnit.findMany.mockResolvedValue([]);
    prisma.courtSurface.findMany.mockResolvedValue([
      {
        id: 's1',
        code: 'MADERA',
        name: 'Madera',
        sports: [Sport.BALONCESTO],
        active: true,
        sortOrder: 1,
      },
    ]);
    const result = await service.findActive();
    expect(result.courtSurfaces).toEqual([
      {
        id: 's1',
        code: 'MADERA',
        name: 'Madera',
        sports: ['BALONCESTO'],
        active: true,
        sortOrder: 1,
      },
    ]);
    expect(prisma.courtSurface.findMany.mock.calls[0][0].where).toEqual({
      active: true,
    });
  });

  describe('unidades de presentación', () => {
    const kg = {
      id: 'u-kg',
      code: 'KILOGRAMO',
      name: 'Kilogramo',
      abbreviation: 'kg',
      active: true,
      sortOrder: 6,
    };

    it('las activas viajan en los catálogos de la app', async () => {
      prisma.amenity.findMany.mockResolvedValue([]);
      prisma.paymentMethod.findMany.mockResolvedValue([]);
      prisma.courtSurface.findMany.mockResolvedValue([]);
      prisma.presentationUnit.findMany.mockResolvedValue([kg]);

      const result = await service.findActive();

      expect(result.presentationUnits).toEqual([kg]);
      expect(prisma.presentationUnit.findMany.mock.calls[0][0].where).toEqual({
        active: true,
      });
    });

    it('crea una al final de la lista', async () => {
      prisma.presentationUnit.findUnique.mockResolvedValue(null);
      prisma.presentationUnit.findFirst.mockResolvedValue({ sortOrder: 15 });
      prisma.presentationUnit.create.mockImplementation(({ data }) => ({
        id: 'u-new',
        active: true,
        ...data,
      }));

      const result = await service.createPresentationUnit({
        code: 'ARROBA',
        name: 'Arroba',
        abbreviation: '@',
      });

      expect(result).toMatchObject({ abbreviation: '@', sortOrder: 16 });
    });

    it('no repite códigos', async () => {
      prisma.presentationUnit.findUnique.mockResolvedValue(kg);
      await expect(
        service.createPresentationUnit({
          code: 'KILOGRAMO',
          name: 'Kilo',
          abbreviation: 'kg',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('lista con la cantidad de productos que la usan', async () => {
      prisma.presentationUnit.findMany.mockResolvedValue([
        { ...kg, _count: { products: 4 } },
      ]);
      const [unit] = await service.findAllPresentationUnits();
      expect(unit.usageCount).toBe(4);
    });

    it('no deja desactivar "Unidad", la de por defecto', async () => {
      prisma.presentationUnit.findUnique.mockResolvedValue({
        ...kg,
        code: 'UNIDAD',
      });
      await expect(
        service.updatePresentationUnit('u-kg', { active: false }),
      ).rejects.toThrow(ConflictException);
      expect(prisma.presentationUnit.update).not.toHaveBeenCalled();
    });

    it('editar una que no existe da 404', async () => {
      prisma.presentationUnit.findUnique.mockResolvedValue(null);
      await expect(
        service.updatePresentationUnit('nope', { name: 'x' }),
      ).rejects.toThrow(NotFoundException);
    });

    describe('resolvePresentationUnitId', () => {
      it('sin id usa "Unidad"', async () => {
        prisma.presentationUnit.findFirst.mockResolvedValue({
          ...kg,
          id: 'u-und',
          code: 'UNIDAD',
        });
        await expect(
          service.resolvePresentationUnitId(undefined),
        ).resolves.toBe('u-und');
        expect(
          prisma.presentationUnit.findFirst.mock.calls[0][0].where,
        ).toEqual({ code: 'UNIDAD' });
      });

      it('rechaza una desactivada o inexistente', async () => {
        prisma.presentationUnit.findFirst.mockResolvedValue({
          ...kg,
          active: false,
        });
        await expect(service.resolvePresentationUnitId('u-kg')).rejects.toThrow(
          BadRequestException,
        );
        prisma.presentationUnit.findFirst.mockResolvedValue(null);
        await expect(service.resolvePresentationUnitId('x')).rejects.toThrow(
          BadRequestException,
        );
      });

      it('conserva la que el producto ya tenía aunque se desactive después', async () => {
        prisma.presentationUnit.findFirst.mockResolvedValue({
          ...kg,
          active: false,
        });
        await expect(
          service.resolvePresentationUnitId('u-kg', 'u-kg'),
        ).resolves.toBe('u-kg');
      });
    });
  });
});
