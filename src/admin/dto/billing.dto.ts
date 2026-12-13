import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PageQueryDto } from '../../common/dto/page.dto.js';
import { SubscriptionPaymentMethod } from '../../generated/prisma/enums.js';
import { MAX_PRICED_COURTS } from '../../common/plan-pricing.js';
import { MAX_SUBSCRIPTION_MONTHS } from './admin.dto.js';

/** Medios que no necesitan cuenta ni referencia. */
export const CASH_METHODS: SubscriptionPaymentMethod[] = [
  SubscriptionPaymentMethod.EFECTIVO,
];

export class RegisterPaymentDto {
  /** Lo que pagó el cliente, en COP. @example 89999 */
  @IsInt()
  @Min(0)
  @Max(1_000_000_000)
  amount: number;

  @ApiProperty({ enum: SubscriptionPaymentMethod })
  @IsEnum(SubscriptionPaymentMethod)
  method: SubscriptionPaymentMethod;

  /** Cuenta, llave o billetera de Mi Cancha que recibió el pago. Obligatoria si no es efectivo. */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  account?: string;

  /** Referencia o número de comprobante. Obligatoria si no es efectivo. */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  reference?: string;

  /** Cuándo se recibió el dinero (por defecto, ahora). */
  @IsOptional()
  @IsDateString()
  paidAt?: string;

  /** Meses que cubre el pago (1 a 36). Por defecto 1. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_SUBSCRIPTION_MONTHS)
  months?: number;

  /** Plan que paga, si cambia o aún no tiene uno de pago. Sin él se renueva el actual. */
  @IsOptional()
  @IsUUID()
  planId?: string;

  /** Canchas contratadas, solo en un plan por canchas. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_PRICED_COURTS)
  courts?: number;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class PaymentsQueryDto extends PageQueryDto {
  @ApiProperty({ enum: SubscriptionPaymentMethod, required: false })
  @IsOptional()
  @IsEnum(SubscriptionPaymentMethod)
  method?: SubscriptionPaymentMethod;

  /** Desde esta fecha (AAAA-MM-DD). */
  @IsOptional()
  @IsDateString()
  from?: string;

  /** Hasta esta fecha (AAAA-MM-DD), inclusive. */
  @IsOptional()
  @IsDateString()
  to?: string;
}

export class BillingOverviewQueryDto {
  /** Días hacia adelante para los próximos a cobrar. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(90)
  dueDays: number = 7;

  /** Días sin actividad para marcar un negocio como en riesgo. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  inactiveDays: number = 14;
}

export class SubscriptionPaymentDto {
  id: string;
  businessId: string;
  businessName: string;
  amount: number;
  @ApiProperty({ enum: SubscriptionPaymentMethod })
  method: SubscriptionPaymentMethod;
  account: string | null;
  reference: string | null;
  paidAt: Date;
  months: number;
  periodStart: Date;
  periodEnd: Date;
  planName: string;
  note: string | null;
  createdAt: Date;
}

export class SubscriptionPaymentPageDto {
  items: SubscriptionPaymentDto[];
  total: number;
  page: number;
  pageSize: number;
  /** Suma de lo cobrado en el filtro actual (todas las páginas), en COP. */
  totalAmount: number;
}

export type DueState =
  'DUE_SOON' | 'GRACE' | 'EXPIRED' | 'TRIAL_ENDING' | 'TRIAL_EXPIRED';

export class DueClientDto {
  businessId: string;
  businessName: string;
  ownerName: string;
  phone: string | null;
  planName: string;
  /** Lo que paga al mes con módulos y descuento, en COP. */
  monthlyTotal: number;
  /** Vencimiento del plan o fin de la prueba. */
  dueDate: Date;
  /** Días que faltan (negativo si ya pasó). */
  daysLeft: number;
  @ApiProperty({
    enum: ['DUE_SOON', 'GRACE', 'EXPIRED', 'TRIAL_ENDING', 'TRIAL_EXPIRED'],
  })
  state: DueState;
  lastPaymentAt: Date | null;
}

export type InactivityReason = 'NO_ACTIVITY' | 'NO_COURTS';

export class InactiveClientDto {
  businessId: string;
  businessName: string;
  ownerName: string;
  phone: string | null;
  planName: string;
  nextPayment: Date;
  isTrial: boolean;
  activeCourts: number;
  lastReservationAt: Date | null;
  lastSaleAt: Date | null;
  lastLoginAt: Date | null;
  /** Días desde la última actividad (o desde que se registró, si no hay ninguna). */
  daysInactive: number;
  @ApiProperty({ enum: ['NO_ACTIVITY', 'NO_COURTS'], isArray: true })
  reasons: InactivityReason[];
}

export class BillingSummaryDto {
  dueSoon: number;
  inGrace: number;
  expired: number;
  trialEnding: number;
  inactive: number;
  /** Lo cobrado en el mes en curso, en COP. */
  collectedThisMonth: number;
  /** Lo que se espera cobrar de los que vencen en el rango, en COP. */
  expectedDue: number;
}

export class BillingOverviewDto {
  summary: BillingSummaryDto;
  upcoming: DueClientDto[];
  inactive: InactiveClientDto[];
}
