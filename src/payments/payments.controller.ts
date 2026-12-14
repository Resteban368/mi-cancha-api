import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthPayload } from '../common/auth/auth-payload.js';
import { CurrentUser } from '../common/auth/current-user.decorator.js';
import { Roles } from '../common/auth/roles.decorator.js';
import { UserRole } from '../generated/prisma/enums.js';
import {
  CreatePaymentDto,
  CreateSplitPaymentDto,
  PaymentDto,
  PaymentsQueryDto,
  PaymentsReportQueryDto,
  RejectPaymentDto,
} from './dto/payment.dto.js';
import { PaymentsService } from './payments.service.js';
import { PaymentsReportService } from './report/payments-report.service.js';
import { todayInBogota } from './report/payments-report.model.js';

@ApiTags('business / payments')
@ApiBearerAuth()
@Roles([UserRole.ADMIN_NEGOCIO])
@Controller('business/payments')
export class PaymentsController {
  constructor(
    private readonly paymentsService: PaymentsService,
    private readonly reportService: PaymentsReportService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Listar pagos (filtrables por estado)' })
  findAll(
    @CurrentUser() user: AuthPayload,
    @Query() query: PaymentsQueryDto,
  ): Promise<PaymentDto[]> {
    return this.paymentsService.findAll(user.sub, query.status);
  }

  @Get('report')
  @ApiOperation({
    summary:
      'Informe de pagos de un día o un rango de fechas, en PDF o Excel (pagos aprobados, con lo de cancha y lo de consumos)',
  })
  @ApiProduces(
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  )
  async report(
    @CurrentUser() user: AuthPayload,
    @Query() query: PaymentsReportQueryDto,
  ): Promise<StreamableFile> {
    const from = query.from ?? query.to ?? todayInBogota();
    const file = await this.reportService.generate(user.sub, {
      from,
      to: query.to ?? from,
      format: query.format,
      method: query.method,
      customer: query.customer,
    });
    return new StreamableFile(file.buffer, {
      type: file.contentType,
      disposition: `attachment; filename="${file.filename}"`,
    });
  }

  @Post()
  @ApiOperation({ summary: 'Registrar un pago recibido por el negocio' })
  create(
    @CurrentUser() user: AuthPayload,
    @Body() dto: CreatePaymentDto,
  ): Promise<PaymentDto> {
    return this.paymentsService.create(user.sub, dto);
  }

  @Post('split')
  @ApiOperation({
    summary:
      'Registrar un pago repartido entre varios métodos (un pago por método)',
  })
  createSplit(
    @CurrentUser() user: AuthPayload,
    @Body() dto: CreateSplitPaymentDto,
  ): Promise<PaymentDto[]> {
    return this.paymentsService.createSplit(user.sub, dto);
  }

  @Patch(':id/approve')
  @ApiOperation({ summary: 'Aprobar un pago pendiente' })
  approve(
    @CurrentUser() user: AuthPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PaymentDto> {
    return this.paymentsService.approve(user.sub, id);
  }

  @Patch(':id/reject')
  @ApiOperation({ summary: 'Rechazar un pago pendiente' })
  reject(
    @CurrentUser() user: AuthPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectPaymentDto,
  ): Promise<PaymentDto> {
    return this.paymentsService.reject(user.sub, id, dto);
  }
}
