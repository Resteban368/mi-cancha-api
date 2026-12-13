import {
  CanActivate,
  ForbiddenException,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { UserRole } from '../../generated/prisma/enums.js';
import type { AuthPayload } from './auth-payload.js';
import { accountBanned, BannedUsersService } from './banned-users.service.js';
import type { AuthenticatedRequest } from './current-user.decorator.js';
import { NO_IMPERSONATION_KEY } from './no-impersonation.decorator.js';
import { IS_PUBLIC_KEY } from './public.decorator.js';

/**
 * Guard global: exige un Bearer token válido salvo en endpoints @Public(),
 * corta las cuentas bloqueadas aunque su token siga vigente, y rechaza
 * tokens forjados cuyo `sub` no exista en la BD o cuyo `role` ya no
 * coincida con el de la cuenta: defensa en profundidad para que, aunque la
 * clave privada RS256 se filtrara, un UUID inventado o un rol manipulado en
 * el payload no basten para obtener acceso total.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
    private readonly accounts: BannedUsersService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const [type, token] = request.headers.authorization?.split(' ') ?? [];
    if (type !== 'Bearer' || !token) {
      throw new UnauthorizedException('Falta el token de acceso');
    }

    let payload: AuthPayload;
    try {
      payload = await this.jwt.verifyAsync<AuthPayload>(token);
    } catch {
      throw new UnauthorizedException('Token inválido o expirado');
    }

    const account = await this.accounts.getAccount(payload.sub);
    if (!account) {
      throw new UnauthorizedException('Token inválido: la cuenta no existe');
    }
    if (account.bannedAt) throw accountBanned();
    if (account.role !== payload.role) {
      throw new UnauthorizedException('Token inválido: el rol no coincide');
    }

    if (payload.imp) await this.assertSupportSession(payload, context);

    request.user = payload;
    return true;
  }

  /**
   * Acceso de soporte: quien entró debe seguir siendo un super admin activo,
   * y no puede tocar las credenciales de la cuenta del negocio.
   */
  private async assertSupportSession(
    payload: AuthPayload,
    context: ExecutionContext,
  ): Promise<void> {
    const admin = await this.accounts.getAccount(payload.imp as string);
    if (!admin || admin.bannedAt || admin.role !== UserRole.SUPER_ADMIN) {
      throw new UnauthorizedException('El acceso de soporte ya no es válido');
    }
    const forbidden = this.reflector.getAllAndOverride<boolean>(
      NO_IMPERSONATION_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (forbidden) {
      throw new ForbiddenException(
        'Esta acción no está disponible en el acceso de soporte',
      );
    }
  }
}
