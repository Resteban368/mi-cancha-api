import { Global, Module } from '@nestjs/common';
import { BannedUsersService } from './banned-users.service.js';
import { RefreshTokenService } from './refresh-token.service.js';

/**
 * Estado de bloqueo de las cuentas (guards, panel de seguridad) y refresh
 * tokens (D13), compartidos por los módulos que emiten sesiones (auth,
 * online-booking) sin que dependan uno del otro.
 */
@Global()
@Module({
  providers: [BannedUsersService, RefreshTokenService],
  exports: [BannedUsersService, RefreshTokenService],
})
export class AccountStatusModule {}
