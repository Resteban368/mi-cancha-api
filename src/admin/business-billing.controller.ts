import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  StreamableFile,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthPayload } from '../common/auth/auth-payload.js';
import { CurrentUser } from '../common/auth/current-user.decorator.js';
import { Roles } from '../common/auth/roles.decorator.js';
import { UserRole } from '../generated/prisma/enums.js';
import { BillingService } from './billing.service.js';
import { BusinessPaymentDto } from './dto/billing.dto.js';

/** El negocio consulta lo que le ha pagado a Mi Cancha; solo lectura. */
@ApiTags('business / account')
@ApiBearerAuth()
@Roles([UserRole.ADMIN_NEGOCIO])
@Controller('business/account/payments')
export class BusinessBillingController {
  constructor(private readonly billing: BillingService) {}

  @Get()
  @ApiOperation({ summary: 'Historial de facturación del negocio' })
  payments(@CurrentUser() user: AuthPayload): Promise<BusinessPaymentDto[]> {
    return this.billing.ownPayments(user.sub);
  }

  @Get(':id/invoice')
  @ApiOperation({ summary: 'Comprobante en PDF de un pago propio' })
  async invoice(
    @CurrentUser() user: AuthPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StreamableFile> {
    const { filename, buffer } = await this.billing.ownInvoice(user.sub, id);
    return new StreamableFile(buffer, {
      type: 'application/pdf',
      disposition: `attachment; filename="${filename}"`,
    });
  }
}
