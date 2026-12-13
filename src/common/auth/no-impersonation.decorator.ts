import { SetMetadata } from '@nestjs/common';

export const NO_IMPERSONATION_KEY = 'noImpersonation';

/**
 * Prohíbe el endpoint durante un acceso de soporte (el super admin entrando
 * como un negocio): cambios de credenciales y otras acciones de la cuenta.
 */
export const NoImpersonation = () => SetMetadata(NO_IMPERSONATION_KEY, true);
