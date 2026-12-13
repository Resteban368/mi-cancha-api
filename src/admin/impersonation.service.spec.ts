import { ConflictException, NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { JwtService } from '@nestjs/jwt';
import {
  createPrismaMock,
  PrismaMock,
} from '../../test/support/prisma-mock.js';
import { UserRole } from '../generated/prisma/enums.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  ImpersonationService,
  SUPPORT_ACCESS_SECONDS,
} from './impersonation.service.js';

describe('ImpersonationService', () => {
  let prisma: PrismaMock;
  let service: ImpersonationService;
  const jwt = { signAsync: vi.fn() };
  const config = { get: vi.fn() };

  const business = (over: Record<string, unknown> = {}) => ({
    id: 'biz-1',
    name: 'Canchas El Golazo',
    owner: {
      id: 'owner-1',
      role: UserRole.ADMIN_NEGOCIO,
      displayName: 'Camilo Méndez',
      bannedAt: null,
      ...over,
    },
  });

  beforeEach(() => {
    prisma = createPrismaMock();
    jwt.signAsync.mockReset().mockResolvedValue('jwt-soporte');
    config.get.mockReset().mockReturnValue('https://negocio.test/');
    service = new ImpersonationService(
      prisma as unknown as PrismaService,
      jwt as unknown as JwtService,
      config as unknown as ConfigService,
    );
  });

  it('firma un token a nombre del dueño, marcado con el admin y de 30 minutos', async () => {
    prisma.business.findUnique.mockResolvedValue(business());
    const before = Date.now();

    const access = await service.startSupportAccess('biz-1', 'adm-1');

    expect(jwt.signAsync).toHaveBeenCalledWith(
      { sub: 'owner-1', role: UserRole.ADMIN_NEGOCIO, imp: 'adm-1' },
      { expiresIn: 1800 },
    );
    expect(SUPPORT_ACCESS_SECONDS).toBe(1800);
    expect(access.expiresAt.getTime()).toBeGreaterThanOrEqual(
      before + 1800_000,
    );
    expect(access.businessName).toBe('Canchas El Golazo');
  });

  it('el enlace lleva el token en el fragmento, no en la consulta', async () => {
    prisma.business.findUnique.mockResolvedValue(business());

    const { url } = await service.startSupportAccess('biz-1', 'adm-1');

    expect(url.startsWith('https://negocio.test/#/negocio/soporte?')).toBe(
      true,
    );
    const query = new URLSearchParams(url.split('?')[1]);
    expect(query.get('token')).toBe('jwt-soporte');
    expect(query.get('name')).toBe('Camilo Méndez');
    expect(url.split('#')[0]).not.toContain('token');
  });

  it('no entra a un negocio que no existe', async () => {
    prisma.business.findUnique.mockResolvedValue(null);
    await expect(
      service.startSupportAccess('nada', 'adm-1'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('no entra si el dueño está bloqueado o no es admin de negocio', async () => {
    prisma.business.findUnique.mockResolvedValue(
      business({ bannedAt: new Date() }),
    );
    await expect(
      service.startSupportAccess('biz-1', 'adm-1'),
    ).rejects.toBeInstanceOf(ConflictException);

    prisma.business.findUnique.mockResolvedValue(
      business({ role: UserRole.JUGADOR }),
    );
    await expect(
      service.startSupportAccess('biz-1', 'adm-1'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(jwt.signAsync).not.toHaveBeenCalled();
  });
});
