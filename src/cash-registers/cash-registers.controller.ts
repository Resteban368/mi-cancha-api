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
import type { AuthPayload } from '../common/auth/auth-payload.js';
import { CurrentUser } from '../common/auth/current-user.decorator.js';
import { Roles } from '../common/auth/roles.decorator.js';
import type { Page } from '../common/dto/page.dto.js';
import { UserRole } from '../generated/prisma/enums.js';
import { CashRegistersService } from './cash-registers.service.js';
import {
  CashRegisterCurrentDto,
  CashRegisterDto,
  CashRegisterSessionDto,
  CashRegisterSessionsQueryDto,
  CashShiftDto,
  CashShiftExpenseDto,
  CashShiftMovementDto,
  CloseShiftDto,
  CreateCashRegisterDto,
  CreateShiftExpenseDto,
  CreateShiftMovementDto,
  OpenShiftDto,
  UpdateCashRegisterDto,
  VoidShiftEntryDto,
} from './dto/cash-register.dto.js';

@ApiTags('business / cash registers')
@ApiBearerAuth()
@Roles([UserRole.ADMIN_NEGOCIO])
@Controller('business/cash-registers')
export class CashRegistersController {
  constructor(private readonly cashRegisters: CashRegistersService) {}

  @Get()
  @ApiOperation({ summary: 'Cajas del negocio (con cajero)' })
  list(@CurrentUser() user: AuthPayload): Promise<CashRegisterDto[]> {
    return this.cashRegisters.listRegisters(user.sub);
  }

  @Post()
  @ApiOperation({ summary: 'Crear una caja' })
  create(
    @CurrentUser() user: AuthPayload,
    @Body() dto: CreateCashRegisterDto,
  ): Promise<CashRegisterDto> {
    return this.cashRegisters.createRegister(user.sub, dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Renombrar o activar/desactivar una caja' })
  update(
    @CurrentUser() user: AuthPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCashRegisterDto,
  ): Promise<CashRegisterDto> {
    return this.cashRegisters.updateRegister(user.sub, id, dto);
  }

  @Get(':id/current')
  @ApiOperation({
    summary: 'Turno activo de esa caja, con lo cobrado hasta ahora',
  })
  current(
    @CurrentUser() user: AuthPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CashRegisterCurrentDto> {
    return this.cashRegisters.current(user.sub, id);
  }

  @Post('shifts/open')
  @ApiOperation({
    summary: 'Abrir una caja o retomar el turno que alguien entregó (PIN)',
  })
  openShift(
    @CurrentUser() user: AuthPayload,
    @Body() dto: OpenShiftDto,
  ): Promise<CashShiftDto> {
    return this.cashRegisters.openShift(user.sub, dto);
  }

  @Post('shifts/close')
  @ApiOperation({
    summary: 'Cerrar el turno: PARCIAL (entrega) o FINAL (cierra la caja)',
  })
  closeShift(
    @CurrentUser() user: AuthPayload,
    @Body() dto: CloseShiftDto,
  ): Promise<CashShiftDto> {
    return this.cashRegisters.closeShift(user.sub, dto);
  }

  @Get('sessions')
  @ApiOperation({ summary: 'Cierres anteriores, con sus turnos' })
  history(
    @CurrentUser() user: AuthPayload,
    @Query() query: CashRegisterSessionsQueryDto,
  ): Promise<Page<CashRegisterSessionDto>> {
    return this.cashRegisters.history(user.sub, query.registerId, query);
  }

  @Post('expenses')
  @ApiOperation({ summary: 'Pago a un proveedor en el turno activo (PIN)' })
  addExpense(
    @CurrentUser() user: AuthPayload,
    @Body() dto: CreateShiftExpenseDto,
  ): Promise<CashShiftExpenseDto> {
    return this.cashRegisters.addExpense(user.sub, dto);
  }

  @Post('expenses/:id/void')
  @ApiOperation({ summary: 'Anular un pago a proveedor (turno activo)' })
  voidExpense(
    @CurrentUser() user: AuthPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VoidShiftEntryDto,
  ): Promise<CashShiftExpenseDto> {
    return this.cashRegisters.voidExpense(user.sub, id, dto);
  }

  @Post('movements')
  @ApiOperation({
    summary: 'Ingreso o retiro manual de efectivo en el turno activo (PIN)',
  })
  addMovement(
    @CurrentUser() user: AuthPayload,
    @Body() dto: CreateShiftMovementDto,
  ): Promise<CashShiftMovementDto> {
    return this.cashRegisters.addMovement(user.sub, dto);
  }

  @Post('movements/:id/void')
  @ApiOperation({ summary: 'Anular un ingreso o retiro (turno activo)' })
  voidMovement(
    @CurrentUser() user: AuthPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VoidShiftEntryDto,
  ): Promise<CashShiftMovementDto> {
    return this.cashRegisters.voidMovement(user.sub, id, dto);
  }
}
