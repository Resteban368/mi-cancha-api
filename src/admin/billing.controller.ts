import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  StreamableFile,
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
  PaymentQuoteDto,
  PaymentQuoteQueryDto,
  PaymentsQueryDto,
  PaymentsReportQueryDto,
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

  @Get('billing/payments/report')
  @ApiOperation({
    summary:
      'Informe de cobros en PDF con los mismos filtros de la lista de pagos',
  })
  async report(
    @Query() query: PaymentsReportQueryDto,
  ): Promise<StreamableFile> {
    const { filename, buffer } = await this.billing.report(query);
    return new StreamableFile(buffer, {
      type: 'application/pdf',
      disposition: `attachment; filename="${filename}"`,
    });
  }

  @Get('billing/payments/:id/invoice')
  @ApiOperation({ summary: 'Comprobante de un pago en PDF' })
  async invoice(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StreamableFile> {
    const { filename, buffer } = await this.billing.invoice(id);
    return new StreamableFile(buffer, {
      type: 'application/pdf',
      disposition: `attachment; filename="${filename}"`,
    });
  }

  @Get('billing/payments')
  @ApiOperation({ summary: 'Pagos de suscripciones registrados' })
  payments(
    @Query() query: PaymentsQueryDto,
  ): Promise<SubscriptionPaymentPageDto> {
    return this.billing.payments(query);
  }

  @Get('clients/:id/payment-quote')
  @ApiOperation({
    summary:
      'Cuánto corresponde cobrar al cliente por N meses (plan, canchas, módulo, descuento y total)',
  })
  quote(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaymentQuoteQueryDto,
  ): Promise<PaymentQuoteDto> {
    return this.billing.quote(id, query);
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
