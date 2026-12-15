import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsIn,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  Matches,
  ValidateNested,
} from 'class-validator';
import { PaymentConcept, PaymentStatus } from '../../generated/prisma/enums.js';
import {
  PAYMENTS_REPORT_FORMATS,
  type PaymentsReportFormat,
} from '../report/payments-report.model.js';
import { CATALOG_CODE_PATTERN } from '../../catalogs/dto/catalog.dto.js';
import { MAX_PAYMENT_LINES } from '../payment-lines.js';

export class PaymentsQueryDto {
  @ApiProperty({ enum: PaymentStatus, required: false })
  @IsOptional()
  @IsEnum(PaymentStatus)
  status?: PaymentStatus;
}

export class PaymentsReportQueryDto {
  /** Primer día del informe (AAAA-MM-DD, hora de Colombia). Por defecto hoy. @example 2026-12-13 */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'from debe ser AAAA-MM-DD' })
  from?: string;

  /** Último día del informe, inclusive (AAAA-MM-DD). Por defecto igual a `from`. @example 2026-12-13 */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'to debe ser AAAA-MM-DD' })
  to?: string;

  /** Por defecto pdf. */
  @ApiProperty({ enum: PAYMENTS_REPORT_FORMATS, required: false })
  @IsOptional()
  @IsIn(PAYMENTS_REPORT_FORMATS)
  format: PaymentsReportFormat = 'pdf';

  /** Código del método de pago (p. ej. NEQUI). Sin él entran todos. */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  method?: string;

  /** Parte del nombre del cliente. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  customer?: string;
}

export class CreatePaymentDto {
  /** @example Camilo Méndez */
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  customerName: string;

  /** Monto con hasta 2 decimales. @example 60000 */
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(1_000_000_000)
  amount: number;

  /** Código del catálogo de métodos de pago (GET /catalogs). @example NEQUI */
  @Matches(CATALOG_CODE_PATTERN, { message: 'method no es un código válido' })
  method: string;

  @ApiProperty({ enum: PaymentConcept })
  @IsEnum(PaymentConcept)
  concept: PaymentConcept;

  /** Obligatoria si el método la exige (p. ej. Nequi). @example M4829310 */
  @IsOptional()
  @IsString()
  @MaxLength(60)
  reference?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;

  /** Reserva a la que se abona el pago. */
  @IsOptional()
  @IsUUID()
  reservationId?: string;

  /**
   * Caja (de las varias con cajero) que recibió el pago. Solo hace falta si
   * el negocio tiene más de una abierta a la vez; con una sola, se detecta sola.
   */
  @IsOptional()
  @IsUUID()
  registerId?: string;
}

/** Una parte de un pago dividido: cuánto se paga con cada método. */
export class PaymentLineDto {
  /** Código del catálogo de métodos de pago (GET /catalogs). @example EFECTIVO */
  @Matches(CATALOG_CODE_PATTERN, { message: 'method no es un código válido' })
  method: string;

  /** Monto con hasta 2 decimales. @example 30000 */
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(1_000_000_000)
  amount: number;

  /** Referencia o comprobante, si el método la pide. */
  @IsOptional()
  @IsString()
  @MaxLength(60)
  reference?: string;
}

/**
 * Pago de una reserva (o a un cliente) repartido entre varios métodos: queda
 * un pago por método, todos con el mismo concepto, cliente y reserva.
 */
export class CreateSplitPaymentDto {
  /** @example Camilo Méndez */
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  customerName: string;

  @ApiProperty({ enum: PaymentConcept })
  @IsEnum(PaymentConcept)
  concept: PaymentConcept;

  @ApiProperty({ type: [PaymentLineDto] })
  @ValidateNested({ each: true })
  @Type(() => PaymentLineDto)
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_PAYMENT_LINES)
  lines: PaymentLineDto[];

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;

  /** Reserva a la que se abona el pago. */
  @IsOptional()
  @IsUUID()
  reservationId?: string;

  /** Caja que recibió el pago, si el negocio tiene varias abiertas. */
  @IsOptional()
  @IsUUID()
  registerId?: string;
}

export class RejectPaymentDto {
  /** @example El comprobante no coincide con el monto */
  @IsString()
  @MinLength(3)
  @MaxLength(300)
  reason: string;
}

export class PaymentDto {
  id: string;
  /** Consecutivo del pago dentro del negocio (Pago #12). */
  number: number;
  customerName: string;
  amount: number;
  /** Código del método de pago. */
  method: string;
  @ApiProperty({ enum: PaymentConcept })
  concept: PaymentConcept;
  receivedAt: Date;
  @ApiProperty({ enum: PaymentStatus })
  status: PaymentStatus;
  reservationId: string | null;
  courtName: string | null;
  reservationStart: Date | null;
  reference: string | null;
  note: string | null;
  rejectionReason: string | null;
  registeredByBusiness: boolean;
  /**
   * Parte del pago que fue para la cancha y parte para productos (consumos
   * o venta suelta). En una reserva, lo pagado cubre primero la cancha y
   * luego los consumos cargados al saldo. Suman `amount`.
   */
  courtAmount: number;
  productsAmount: number;
  /**
   * Nombre del cupón de fidelización al que este pago le sumó un sello (por
   * dejar la reserva pagada por completo); null si no sumó ninguno.
   */
  loyaltyStampCoupon: string | null;
}
