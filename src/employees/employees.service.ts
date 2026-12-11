import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { BusinessesService } from '../businesses/businesses.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  CreateEmployeeDto,
  EmployeeDto,
  UpdateEmployeeDto,
} from './dto/employee.dto.js';

const BCRYPT_ROUNDS = 12;

export interface VerifiedEmployee {
  id: string;
  name: string;
}

/**
 * Cajeros del negocio (CashMode.MULTIPLE): no son cuentas de la API, solo
 * identifican con cédula + PIN quién abre, cierra o mueve efectivo en una
 * caja (ver CashRegistersService).
 */
@Injectable()
export class EmployeesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly businesses: BusinessesService,
  ) {}

  async list(ownerId: string): Promise<EmployeeDto[]> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const employees = await this.prisma.employee.findMany({
      where: { businessId },
      orderBy: { name: 'asc' },
    });
    return employees.map(toDto);
  }

  async create(
    ownerId: string,
    dto: CreateEmployeeDto,
  ): Promise<EmployeeDto> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    await this.assertDocumentFree(businessId, dto.documentId);
    const employee = await this.prisma.employee.create({
      data: {
        businessId,
        name: dto.name,
        documentId: dto.documentId,
        pinHash: await bcrypt.hash(dto.pin, BCRYPT_ROUNDS),
      },
    });
    return toDto(employee);
  }

  async update(
    ownerId: string,
    id: string,
    dto: UpdateEmployeeDto,
  ): Promise<EmployeeDto> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const current = await this.prisma.employee.findFirst({
      where: { id, businessId },
      select: { id: true },
    });
    if (!current) throw new NotFoundException('El cajero no existe');
    const employee = await this.prisma.employee.update({
      where: { id },
      data: {
        name: dto.name,
        isActive: dto.isActive,
        pinHash: dto.pin
          ? await bcrypt.hash(dto.pin, BCRYPT_ROUNDS)
          : undefined,
      },
    });
    return toDto(employee);
  }

  /** Verifica cédula + PIN y devuelve el cajero (para abrir/cerrar/mover efectivo). */
  async verifyCredentials(
    businessId: string,
    documentId: string,
    pin: string,
  ): Promise<VerifiedEmployee> {
    const employee = await this.prisma.employee.findFirst({
      where: { businessId, documentId, isActive: true },
    });
    if (!employee || !(await bcrypt.compare(pin, employee.pinHash))) {
      // 403, no 401: no es un problema de sesión del admin, es un PIN de
      // cajero equivocado. Un 401 haría que el cliente lo confunda con un
      // token vencido y reintente renovando la sesión en cada PIN fallido.
      throw new ForbiddenException('Cédula o PIN incorrectos');
    }
    return { id: employee.id, name: employee.name };
  }

  private async assertDocumentFree(
    businessId: string,
    documentId: string,
  ): Promise<void> {
    const taken = await this.prisma.employee.findFirst({
      where: { businessId, documentId },
      select: { id: true },
    });
    if (taken) {
      throw new ConflictException('Ya existe un cajero con esa cédula');
    }
  }
}

function toDto(e: {
  id: string;
  name: string;
  documentId: string;
  isActive: boolean;
}): EmployeeDto {
  return { id: e.id, name: e.name, documentId: e.documentId, isActive: e.isActive };
}
