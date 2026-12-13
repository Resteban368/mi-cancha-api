import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsInt,
  IsNumber,
  IsOptional,
  IsUUID,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';

/** Qué tan llena está la caja respecto del tope. */
export enum CashLimitLevel {
  /** Por debajo del porcentaje de aviso. */
  OK = 'OK',
  /** Ya pasó el porcentaje de aviso (p. ej. 90%) pero no el tope. */
  WARNING = 'WARNING',
  /** Llegó o pasó el tope: no se aceptan más cobros en efectivo. */
  REACHED = 'REACHED',
}

export const DEFAULT_WARN_PERCENT = 90;

export class UpdateCashLimitDto {
  /**
   * Tope de efectivo por caja (o turno) en pesos. null = sin tope.
   * @example 2000000
   */
  @ValidateIf((_, value) => value !== null)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1000)
  @Max(1_000_000_000)
  limit: number | null;

  /**
   * Porcentaje del tope en que se avisa (1 a 99). Por defecto 90.
   * @example 90
   */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(99)
  warnPercent?: number;
}

export class CashLimitQueryDto {
  /** Caja (modo con cajeros). Sin ella se mira la caja única. */
  @IsOptional()
  @IsUUID()
  registerId?: string;
}

export class CashLimitStatusDto {
  /** Efectivo que hay hoy en esa caja o turno. */
  cash: number;
  /** cash / limit en %, redondeado (puede pasar de 100). */
  percent: number;
  @ApiProperty({ enum: CashLimitLevel })
  level: CashLimitLevel;
  /** Cuánto falta para el tope (0 si ya llegó). */
  remaining: number;
}

export class CashLimitDto {
  /** Tope configurado; null = sin tope. */
  limit: number | null;
  warnPercent: number;
  /** null si no hay tope o no hay una caja abierta que medir. */
  @ApiPropertyOptional({ type: CashLimitStatusDto, nullable: true })
  status: CashLimitStatusDto | null;
}
