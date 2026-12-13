import {
  Injectable,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { AuthPayload } from '../common/auth/auth-payload.js';
import { UserRole } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SupportAccessDto } from './dto/impersonation.dto.js';

/** Vigencia del acceso de soporte: 30 minutos, sin refresh token. */
export const SUPPORT_ACCESS_SECONDS = 30 * 60;

/**
 * «Entrar como negocio» desde el panel admin: un access token de corta
 * duración a nombre del dueño del negocio, marcado con el super admin que
 * lo pidió (`imp`). No se entrega refresh token: al vencer hay que pedirlo
 * de nuevo desde el panel.
 */
@Injectable()
export class ImpersonationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  async startSupportAccess(
    businessId: string,
    adminId: string,
  ): Promise<SupportAccessDto> {
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: {
        id: true,
        name: true,
        owner: {
          select: { id: true, role: true, displayName: true, bannedAt: true },
        },
      },
    });
    if (!business) throw new NotFoundException('El negocio no existe');
    const owner = business.owner;
    if (owner.role !== UserRole.ADMIN_NEGOCIO) {
      throw new ConflictException(
        'El responsable del negocio no es un administrador',
      );
    }
    if (owner.bannedAt) {
      throw new ConflictException('La cuenta del negocio está bloqueada');
    }

    const payload: AuthPayload = {
      sub: owner.id,
      role: owner.role,
      imp: adminId,
    };
    const accessToken = await this.jwt.signAsync(payload, {
      expiresIn: SUPPORT_ACCESS_SECONDS,
    });
    const expiresAt = new Date(Date.now() + SUPPORT_ACCESS_SECONDS * 1000);

    const origin = (
      this.config.get<string>('NEGOCIO_APP_URL') ??
      'https://negocio.micanchaapp.com'
    ).replace(/\/+$/, '');
    // El token va en el fragmento (#): el navegador no lo envía al servidor
    // ni queda en sus registros.
    const params = new URLSearchParams({
      token: accessToken,
      name: owner.displayName,
    });
    return {
      businessId: business.id,
      businessName: business.name,
      ownerName: owner.displayName,
      expiresAt,
      url: `${origin}/#/negocio/soporte?${params}`,
    };
  }
}
