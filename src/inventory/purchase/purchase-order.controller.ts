import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthPayload } from '../../common/auth/auth-payload.js';
import { CurrentUser } from '../../common/auth/current-user.decorator.js';
import { Roles } from '../../common/auth/roles.decorator.js';
import type { Page } from '../../common/dto/page.dto.js';
import { UserRole } from '../../generated/prisma/enums.js';
import {
  PurchaseOrderDetailDto,
  PurchaseOrderDto,
  PurchaseOrdersQueryDto,
  PurchaseSuggestionDto,
  ReceivePurchaseOrderDto,
  SavePurchaseOrderDto,
} from './purchase-order.dto.js';
import { PurchaseOrderService } from './purchase-order.service.js';

@ApiTags('business / inventory / purchase-orders')
@ApiBearerAuth()
@Roles([UserRole.ADMIN_NEGOCIO])
@Controller('business/inventory/purchase-orders')
export class PurchaseOrderController {
  constructor(private readonly service: PurchaseOrderService) {}

  @Get('suggestions')
  @ApiOperation({
    summary:
      'Productos en o bajo su mínimo con cuánto pedir (descuenta lo ya pedido)',
  })
  suggestions(
    @CurrentUser() user: AuthPayload,
  ): Promise<PurchaseSuggestionDto[]> {
    return this.service.suggestions(user.sub);
  }

  @Post()
  @ApiOperation({ summary: 'Crea una orden de compra (queda PENDIENTE)' })
  create(
    @CurrentUser() user: AuthPayload,
    @Body() dto: SavePurchaseOrderDto,
  ): Promise<PurchaseOrderDetailDto> {
    return this.service.create(user.sub, dto);
  }

  @Get()
  @ApiOperation({ summary: 'Órdenes de compra (más recientes primero)' })
  list(
    @CurrentUser() user: AuthPayload,
    @Query() query: PurchaseOrdersQueryDto,
  ): Promise<Page<PurchaseOrderDto>> {
    return this.service.list(user.sub, query);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Detalle de la orden: líneas, recibido y pendiente',
  })
  detail(
    @CurrentUser() user: AuthPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PurchaseOrderDetailDto> {
    return this.service.detail(user.sub, id);
  }

  @Put(':id')
  @ApiOperation({
    summary:
      'Edita la orden (reemplaza sus líneas); solo si todavía no ha recibido nada',
  })
  update(
    @CurrentUser() user: AuthPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SavePurchaseOrderDto,
  ): Promise<PurchaseOrderDetailDto> {
    return this.service.update(user.sub, id, dto);
  }

  @Post(':id/receive')
  @ApiOperation({
    summary:
      'Recibe mercancía de la orden (total o parcial): entra al stock como entrada',
  })
  receive(
    @CurrentUser() user: AuthPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReceivePurchaseOrderDto,
  ): Promise<PurchaseOrderDetailDto> {
    return this.service.receive(user.sub, id, dto);
  }

  @Post(':id/cancel')
  @ApiOperation({
    summary:
      'Cancela lo que falta por llegar; lo ya recibido queda en el stock',
  })
  cancel(
    @CurrentUser() user: AuthPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PurchaseOrderDetailDto> {
    return this.service.cancel(user.sub, id);
  }
}
