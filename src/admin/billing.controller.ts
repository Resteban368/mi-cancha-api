import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthPayload } from '../common/auth/auth-payload.js';
import { CurrentUser } from '../common/auth/current-user.decorator.js';
import { Roles } from '../common/auth/roles.decorator.js';
import { UserRole } from '../generated/prisma/enums.js';
import { BillingService } from './billing.service.js';
import {
  BillingOverviewDto,
  BillingOverviewQueryDto,
  PaymentsQueryDto,
  RegisterPaymentDto,
  SubscriptionPaymentDto,
  SubscriptionPaymentPageDto,
} from './dto/billing.dto.js';

@ApiTags('admin')
@ApiBearerAuth()
@Roles([UserRole.SUPER_ADMIN])
@Controller('admin')
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Get('billing/overview')
  @ApiOperation({
    summary: 'Cobros: próximos a cobrar y negocios sin actividad',
  })
  overview(
    @Query() query: BillingOverviewQueryDto,
  ): Promise<BillingOverviewDto> {
    return this.billing.overview(query);
  }

  @Get('billing/payments')
  @ApiOperation({ summary: 'Pagos de suscripciones registrados' })
  payments(
    @Query() query: PaymentsQueryDto,
  ): Promise<SubscriptionPaymentPageDto> {
    return this.billing.payments(query);
  }

  @Get('clients/:id/payments')
  @ApiOperation({ summary: 'Pagos de suscripción de un cliente' })
  clientPayments(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<SubscriptionPaymentDto[]> {
    return this.billing.clientPayments(id);
  }

  @Post('clients/:id/payments')
  @ApiOperation({
    summary: 'Registra un pago de suscripción y renueva el plan',
    description:
      'Renueva por los meses pagados: desde el vencimiento si el plan sigue vigente, desde hoy si ya venció. Con planId asigna o cambia el plan.',
  })
  register(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RegisterPaymentDto,
    @CurrentUser() user: AuthPayload,
  ): Promise<SubscriptionPaymentDto> {
    return this.billing.registerPayment(id, dto, user.sub);
  }
}
