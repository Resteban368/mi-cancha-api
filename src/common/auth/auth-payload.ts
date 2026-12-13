import type { UserRole } from '../../generated/prisma/enums.js';

/** Contenido del JWT emitido por la API. */
export interface AuthPayload {
  sub: string;
  role: UserRole;
  /** Solo en el acceso de soporte: el super admin que entró como este negocio. */
  imp?: string;
}
