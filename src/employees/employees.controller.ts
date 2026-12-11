import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthPayload } from '../common/auth/auth-payload.js';
import { CurrentUser } from '../common/auth/current-user.decorator.js';
import { Roles } from '../common/auth/roles.decorator.js';
import { UserRole } from '../generated/prisma/enums.js';
import {
  CreateEmployeeDto,
  EmployeeDto,
  UpdateEmployeeDto,
} from './dto/employee.dto.js';
import { EmployeesService } from './employees.service.js';

@ApiTags('business / employees')
@ApiBearerAuth()
@Roles([UserRole.ADMIN_NEGOCIO])
@Controller('business/employees')
export class EmployeesController {
  constructor(private readonly employeesService: EmployeesService) {}

  @Get()
  @ApiOperation({ summary: 'Cajeros del negocio' })
  list(@CurrentUser() user: AuthPayload): Promise<EmployeeDto[]> {
    return this.employeesService.list(user.sub);
  }

  @Post()
  @ApiOperation({ summary: 'Registrar un cajero (cédula + PIN)' })
  create(
    @CurrentUser() user: AuthPayload,
    @Body() dto: CreateEmployeeDto,
  ): Promise<EmployeeDto> {
    return this.employeesService.create(user.sub, dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Editar un cajero, cambiarle el PIN o desactivarlo' })
  update(
    @CurrentUser() user: AuthPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateEmployeeDto,
  ): Promise<EmployeeDto> {
    return this.employeesService.update(user.sub, id, dto);
  }
}
