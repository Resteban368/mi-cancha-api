import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { CATALOG_CODE_PATTERN } from '../../catalogs/dto/catalog.dto.js';
import {
  CashMovementType,
  CashShiftCloseType,
} from '../../generated/prisma/enums.js';
import { CashMethodDto } from '../../cash/dto/cash.dto.js';
import { PageQueryDto } from '../../common/dto/page.dto.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const PIN_PATTERN = /^[0-9]{4,6}$/;
const DOCUMENT_PATTERN = /^[0-9]{5,15}$/;

export class CreateCashRegisterDto {
  /** @example Caja 1 */
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name: string;
}

export class UpdateCashRegisterDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CashRegisterSessionsQueryDto extends PageQueryDto {
  @IsOptional()
  @IsUUID()
  registerId?: string;
}

export class CashRegisterDto {
  id: string;
  name: string;
  isActive: boolean;
  /** true si tiene una caja abierta ahora mismo. */
  open: boolean;
}

/** Quién hace la acción: todas las acciones de caja piden cédula + PIN del cajero. */
export class EmployeeCredentialsDto {
  @Transform(trim)
  @IsString()
  @Matches(DOCUMENT_PATTERN)
  documentId: string;

  @IsString()
  @Matches(PIN_PATTERN)
  pin: string;
}

export class OpenShiftDto extends EmployeeCredentialsDto {
  @IsUUID()
  registerId: string;

  /**
   * Efectivo con que arranca. Obligatorio si la caja estaba cerrada (abre una
   * nueva); si solo retoma un turno que alguien entregó (cierre PARCIAL), se
   * ignora y se usa lo que contó el turno anterior.
   */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1_000_000_000)
  openingCash?: number;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class CloseShiftDto extends EmployeeCredentialsDto {
  @IsUUID()
  registerId: string;

  /** Efectivo contado al entregar o cerrar. @example 242500 */
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1_000_000_000)
  countedCash: number;

  /** PARCIAL = entrega la caja a otro cajero (sigue abierta); FINAL = la cierra del todo. */
  @ApiProperty({ enum: CashShiftCloseType })
  @IsEnum(CashShiftCloseType)
  closeType: CashShiftCloseType;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class CreateShiftExpenseDto extends EmployeeCredentialsDto {
  @IsUUID()
  registerId: string;

  @IsUUID()
  supplierId: string;

  /** @example 120000 */
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(1_000_000_000)
  amount: number;

  /** Código del catálogo de métodos de pago. Si es EFECTIVO sale de la caja. @example EFECTIVO */
  @Matches(CATALOG_CODE_PATTERN, { message: 'method no es un código válido' })
  method: string;

  /** Qué se pagó. @example Pedido de bebidas */
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  concept: string;
}

export class CreateShiftMovementDto {
  @IsUUID()
  registerId: string;

  /**
   * Cédula y PIN del cajero del turno. Solo el RETIRO (la recogida de dinero)
   * puede omitirlos: entonces lo registra el administrador, que no necesita
   * PIN. Un ingreso siempre los pide.
   */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Matches(DOCUMENT_PATTERN)
  documentId?: string;

  @IsOptional()
  @IsString()
  @Matches(PIN_PATTERN)
  pin?: string;

  /** INGRESO = se agrega efectivo; RETIRO = se saca efectivo. */
  @ApiProperty({ enum: CashMovementType })
  @IsEnum(CashMovementType)
  type: CashMovementType;

  /** @example 50000 */
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(1_000_000_000)
  amount: number;

  /** @example Consignación Bancolombia */
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  reason: string;
}

export class VoidShiftEntryDto {
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(300)
  reason: string;
}

export class CashShiftExpenseDto {
  id: string;
  supplierId: string | null;
  supplierName: string;
  amount: number;
  method: string;
  methodName: string;
  concept: string;
  createdAt: Date;
  createdByName: string | null;
  voidedAt: Date | null;
  voidReason: string | null;
}

export class CashShiftMovementDto {
  id: string;
  @ApiProperty({ enum: CashMovementType })
  type: CashMovementType;
  amount: number;
  reason: string;
  createdAt: Date;
  createdByName: string | null;
  voidedAt: Date | null;
  voidReason: string | null;
}

export class CashShiftDto {
  id: string;
  sessionId: string;
  registerId: string;
  registerName: string;
  employeeName: string;
  openingCash: number;
  openedAt: Date;
  closedAt: Date | null;
  @ApiProperty({ enum: CashShiftCloseType, nullable: true })
  closeType: CashShiftCloseType | null;
  note: string | null;
  /** Cobrado por método en este turno (de mayor a menor), hasta ahora o al cerrarlo. */
  @ApiProperty({ type: [CashMethodDto] })
  methods: CashMethodDto[];
  collected: number;
  /** Base + cobrado en efectivo + ingresos − pagos en efectivo − retiros. */
  expectedCash: number;
  countedCash: number | null;
  /** countedCash - expectedCash; negativo = faltante. */
  difference: number | null;
  @ApiProperty({ type: [CashShiftExpenseDto] })
  expenses: CashShiftExpenseDto[];
  expensesTotal: number;
  cashExpensesTotal: number;
  @ApiProperty({ type: [CashShiftMovementDto] })
  movements: CashShiftMovementDto[];
  cashInTotal: number;
  cashOutTotal: number;
}

export class CashRegisterSessionDto {
  id: string;
  registerId: string;
  registerName: string;
  openedAt: Date;
  closedAt: Date | null;
  @ApiProperty({ type: [CashShiftDto] })
  shifts: CashShiftDto[];
}

export class CashRegisterCurrentDto {
  register: CashRegisterDto;
  /** El turno que hay abierto en esa caja ahora, o null si está cerrada o sin nadie. */
  @ApiProperty({ type: CashShiftDto, nullable: true })
  activeShift: CashShiftDto | null;
  /** true si la caja está abierta pero nadie tiene el turno (alguien hizo un cierre parcial). */
  waitingForPickup: boolean;
}
