import { Body, Controller, Get, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthPayload } from '../common/auth/auth-payload.js';
import { CurrentUser } from '../common/auth/current-user.decorator.js';
import { Roles } from '../common/auth/roles.decorator.js';
import { UserRole } from '../generated/prisma/enums.js';
import { CashLimitService } from './cash-limit.service.js';
import {
  CashLimitDto,
  CashLimitQueryDto,
  UpdateCashLimitDto,
} from './dto/cash-limit.dto.js';

@ApiTags('business / cash')
@ApiBearerAuth()
@Roles([UserRole.ADMIN_NEGOCIO])
@Controller('business/cash/limit')
export class CashLimitController {
  constructor(private readonly limits: CashLimitService) {}

  @Get()
  @ApiOperation({
    summary:
      'Tope de efectivo del negocio y cuánto lleva la caja (o turno) abierta',
  })
  get(
    @CurrentUser() user: AuthPayload,
    @Query() query: CashLimitQueryDto,
  ): Promise<CashLimitDto> {
    return this.limits.get(user.sub, query.registerId);
  }

  @Put()
  @ApiOperation({
    summary:
      'Fijar el tope de efectivo y el % de aviso (limit null = sin tope)',
  })
  update(
    @CurrentUser() user: AuthPayload,
    @Body() dto: UpdateCashLimitDto,
  ): Promise<CashLimitDto> {
    return this.limits.update(user.sub, dto);
  }
}
