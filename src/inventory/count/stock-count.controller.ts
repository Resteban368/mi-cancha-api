import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthPayload } from '../../common/auth/auth-payload.js';
import { CurrentUser } from '../../common/auth/current-user.decorator.js';
import { Roles } from '../../common/auth/roles.decorator.js';
import type { Page } from '../../common/dto/page.dto.js';
import { UserRole } from '../../generated/prisma/enums.js';
import {
  ApproveStockCountDto,
  SaveStockCountDto,
  StartStockCountDto,
  StockCountDetailDto,
  StockCountDto,
  StockCountsQueryDto,
} from './stock-count.dto.js';
import { StockCountService } from './stock-count.service.js';

@ApiTags('business / inventory / counts')
@ApiBearerAuth()
@Roles([UserRole.ADMIN_NEGOCIO])
@Controller('business/inventory/counts')
export class StockCountController {
  constructor(private readonly service: StockCountService) {}

  @Post()
  @ApiOperation({
    summary:
      'Inicia un conteo físico: congela el stock de los productos con control (uno abierto a la vez)',
  })
  start(
    @CurrentUser() user: AuthPayload,
    @Body() dto: StartStockCountDto,
  ): Promise<StockCountDetailDto> {
    return this.service.start(user.sub, dto);
  }

  @Get()
  @ApiOperation({ summary: 'Historial de conteos (más recientes primero)' })
  list(
    @CurrentUser() user: AuthPayload,
    @Query() query: StockCountsQueryDto,
  ): Promise<Page<StockCountDto>> {
    return this.service.list(user.sub, query);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Detalle del conteo: productos, contados y diferencias',
  })
  detail(
    @CurrentUser() user: AuthPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StockCountDetailDto> {
    return this.service.detail(user.sub, id);
  }

  @Patch(':id/items')
  @ApiOperation({
    summary: 'Guarda lo contado (puede ser por partes); no cambia el stock',
  })
  save(
    @CurrentUser() user: AuthPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SaveStockCountDto,
  ): Promise<StockCountDetailDto> {
    return this.service.save(user.sub, id, dto);
  }

  @Post(':id/approve')
  @ApiOperation({
    summary:
      'Aprueba el conteo: aplica las diferencias de los contados al stock como ajustes',
  })
  approve(
    @CurrentUser() user: AuthPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApproveStockCountDto,
  ): Promise<StockCountDetailDto> {
    return this.service.approve(user.sub, id, dto);
  }

  @Post(':id/cancel')
  @ApiOperation({ summary: 'Cancela el conteo sin cambiar el stock' })
  cancel(
    @CurrentUser() user: AuthPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StockCountDetailDto> {
    return this.service.cancel(user.sub, id);
  }
}
