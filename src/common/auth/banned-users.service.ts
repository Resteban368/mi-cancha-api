import { ForbiddenException, Injectable } from '@nestjs/common';
import type { UserRole } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';

export const ACCOUNT_BANNED_CODE = 'ACCOUNT_BANNED';
export const ACCOUNT_BANNED_MESSAGE =
  'Tu cuenta está bloqueada. Contacta a soporte.';

/** 403 con código estable para que las apps cierren la sesión y avisen. */
export function accountBanned(): ForbiddenException {
  return new ForbiddenException({
    statusCode: 403,
    error: 'Forbidden',
    code: ACCOUNT_BANNED_CODE,
    message: ACCOUNT_BANNED_MESSAGE,
  });
}

/** Lanza ACCOUNT_BANNED si la cuenta está bloqueada. */
export function assertNotBanned(user: { bannedAt: Date | null }): void {
  if (user.bannedAt) throw accountBanned();
}

/** Cuánto se recuerda el estado de una cuenta: es el máximo retraso entre instancias del servidor. */
const CACHE_TTL_MS = 15_000;
const CACHE_MAX_ENTRIES = 5_000;

interface CachedAccount {
  exists: boolean;
  role: UserRole | null;
  bannedAt: Date | null;
  until: number;
}

/**
 * Estado real de la cuenta en la BD (existencia, rol y bloqueo). Se consulta en
 * cada petición autenticada —para cortar sesiones de cuentas bloqueadas y para
 * que el JwtAuthGuard rechace tokens forjados con un `sub` inventado o un
 * `role` que ya no coincide con el de la cuenta—, así que recuerda la
 * respuesta unos segundos en vez de ir a la base cada vez.
 */
@Injectable()
export class BannedUsersService {
  private readonly cache = new Map<string, CachedAccount>();

  constructor(private readonly prisma: PrismaService) {}

  async isBanned(userId: string, now = Date.now()): Promise<boolean> {
    const account = await this.getAccount(userId, now);
    return account != null && account.bannedAt != null;
  }

  /**
   * Rol y bloqueo actuales de la cuenta, o `null` si el `sub` del token no
   * existe en la BD (p. ej. un UUID inventado para forjar un token).
   */
  async getAccount(
    userId: string,
    now = Date.now(),
  ): Promise<{ role: UserRole; bannedAt: Date | null } | null> {
    const cached = this.cache.get(userId);
    if (cached && cached.until > now) {
      return cached.exists
        ? { role: cached.role as UserRole, bannedAt: cached.bannedAt }
        : null;
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { role: true, bannedAt: true },
    });
    if (this.cache.size >= CACHE_MAX_ENTRIES) this.cache.clear();
    this.cache.set(userId, {
      exists: Boolean(user),
      role: user?.role ?? null,
      bannedAt: user?.bannedAt ?? null,
      until: now + CACHE_TTL_MS,
    });
    return user ? { role: user.role, bannedAt: user.bannedAt } : null;
  }

  /** Olvida lo que sabe de la cuenta: se llama al bloquearla o desbloquearla. */
  forget(userId: string): void {
    this.cache.delete(userId);
  }
}
