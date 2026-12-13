import {
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthPayload } from '../common/auth/auth-payload.js';
import { CurrentUser } from '../common/auth/current-user.decorator.js';
import { NoImpersonation } from '../common/auth/no-impersonation.decorator.js';
import { Roles } from '../common/auth/roles.decorator.js';
import { UserRole } from '../generated/prisma/enums.js';
import { SupportAccessDto } from './dto/impersonation.dto.js';
import { ImpersonationService } from './impersonation.service.js';

@ApiTags('admin')
@ApiBearerAuth()
@Roles([UserRole.SUPER_ADMIN])
@Controller('admin')
export class ImpersonationController {
  constructor(private readonly impersonation: ImpersonationService) {}

  @Post('clients/:id/support-access')
  @HttpCode(HttpStatus.OK)
  @NoImpersonation()
  @ApiOperation({
    summary:
      'Entrar como el negocio: enlace de acceso de soporte que vence en 30 minutos',
  })
  supportAccess(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() admin: AuthPayload,
  ): Promise<SupportAccessDto> {
    return this.impersonation.startSupportAccess(id, admin.sub);
  }
}
