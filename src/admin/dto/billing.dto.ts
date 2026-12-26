import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Matches,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { PageQueryDto } from '../../common/dto/page.dto.js';
import { SubscriptionPaymentMethod } from '../../generated/prisma/enums.js';
import { MAX_PRICED_COURTS } from '../../common/plan-pricing.js';
import { MAX_SUBSCRIPTION_MONTHS } from './admin.dto.js';

/** Medios que no necesitan cuenta ni referencia. */
export const CASH_METHODS: SubscriptionPaymentMethod[] = [
  SubscriptionPaymentMethod.EFECTIVO,
];

/** Nombre de cada medio de pago, para pantallas e informes. */
export const PAYMENT_METHOD_NAMES: Record<SubscriptionPaymentMethod, string> = {
  TRANSFERENCIA: 'Transferencia bancaria',
  EFECTIVO: 'Efectivo',
  NEQUI: 'Nequi',
  DAVIPLATA: 'Daviplata',
  BRE_B: 'Bre-B',
};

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

  /**
   * Descuento solo para este cobro; reemplaza al fijo del cliente. Sin él se aplica el fijo.
   */
  @ApiProperty({ enum: ['PERCENT', 'AMOUNT'], required: false })
  @IsOptional()
  @IsIn(['PERCENT', 'AMOUNT'])
  discountType?: 'PERCENT' | 'AMOUNT';

  /** Porcentaje (0 a 100) o COP sobre el total de todos los meses. 0 = sin descuento. */
  @ValidateIf((o: { discountType?: string }) => o.discountType !== undefined)
  @IsInt()
  @Min(0)
  @Max(1_000_000_000)
  discountValue?: number;

  /** Motivo del descuento de este cobro. */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  discountReason?: string;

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

/** Filtros del informe de cobros (los mismos de la lista, sin paginar). */
export class PaymentsReportQueryDto {
  @ApiProperty({ enum: SubscriptionPaymentMethod, required: false })
  @IsOptional()
  @IsEnum(SubscriptionPaymentMethod)
  method?: SubscriptionPaymentMethod;

  /** Desde este día (AAAA-MM-DD, hora de Colombia). */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from?: string;

  /** Hasta este día (AAAA-MM-DD), inclusive. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  to?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class PaymentQuoteQueryDto {
  /** Meses a cobrar (1 a 36). Por defecto 1. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_SUBSCRIPTION_MONTHS)
  months: number = 1;

  /** Plan a cobrar, si cambia o aún no tiene uno de pago. */
  @IsOptional()
  @IsUUID()
  planId?: string;

  /** Canchas, solo en un plan por canchas. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PRICED_COURTS)
  courts?: number;

  /**
   * Descuento solo para este cobro; reemplaza al fijo del cliente. Sin él se aplica el fijo.
   */
  @ApiProperty({ enum: ['PERCENT', 'AMOUNT'], required: false })
  @IsOptional()
  @IsIn(['PERCENT', 'AMOUNT'])
  discountType?: 'PERCENT' | 'AMOUNT';

  /** Porcentaje (0 a 100) o COP sobre el total de todos los meses. 0 = sin descuento. */
  @ValidateIf((o: { discountType?: string }) => o.discountType !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1_000_000_000)
  discountValue?: number;
}

/** Cuánto corresponde cobrar a un cliente por N meses, desglosado. */
export class PaymentQuoteDto {
  businessId: string;
  businessName: string;
  /** Está en prueba o sin plan: hay que elegir el plan que paga. */
  needsPlan: boolean;
  /** Plan de pago vigente (null si está en prueba o sin plan). */
  currentPlanName: string | null;
  planName: string | null;
  courts: number | null;
  /** Canchas activas del negocio, para comparar con las contratadas. */
  activeCourts: number;
  months: number;
  planMonthly: number;
  salesModuleMonthly: number;
  discountMonthly: number;
  discountTotal: number;
  discountLabel: string | null;
  monthlyTotal: number;
  /** Lo que paga hoy al mes con su plan vigente, módulo y descuento fijo; null sin plan de pago. */
  currentMonthly: number | null;
  /** Descuento fijo que se aplicaría a este plan, para precargarlo en el cobro. */
  fixedDiscountType: 'PERCENT' | 'AMOUNT' | null;
  fixedDiscountValue: number | null;
  totalDue: number;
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
  /** Consecutivo del comprobante. */
  number: number;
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
  /** Desglose al momento del pago; en los pagos anteriores al desglose todo va en 0 (`totalDue` 0). */
  courts: number | null;
  planMonthly: number;
  salesModuleMonthly: number;
  discountMonthly: number;
  /** Descuento de todo el pago. */
  discountTotal: number;
  discountLabel: string | null;
  /** Lo que correspondía pagar por todos los meses; `amount` es lo que se pagó. */
  totalDue: number;
  note: string | null;
  createdAt: Date;
}

/** Un pago tal como lo ve el negocio: sin la nota interna, la cuenta receptora ni quién lo registró. */
export class BusinessPaymentDto {
  id: string;
  number: number;
  paidAt: Date;
  planName: string;
  courts: number | null;
  months: number;
  periodStart: Date;
  periodEnd: Date;
  /** Descuento de todo el pago, en COP. */
  discountTotal: number;
  /** Lo que correspondía pagar (0 en los pagos anteriores al desglose). */
  totalDue: number;
  /** Lo que se pagó. */
  amount: number;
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
