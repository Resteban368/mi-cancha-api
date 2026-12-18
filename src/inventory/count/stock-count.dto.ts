import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PageQueryDto } from '../../common/dto/page.dto.js';
import {
  StockAdjustmentReason,
  StockCountStatus,
} from '../../generated/prisma/enums.js';
import { ProductUnitDto } from '../../sales/dto/sale.dto.js';
import { MAX_STOCK } from '../dto/inventory.dto.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class StartStockCountDto {
  /** Nombre del conteo. @example Cierre de diciembre */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class StockCountLineInputDto {
  @IsUUID()
  productId: string;

  /** Lo que se contó, en la unidad del producto. null deja el producto sin contar. @example 18 */
  @ApiProperty({ type: Number, nullable: true, example: 18 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(MAX_STOCK)
  countedStock: number | null;
}

export class SaveStockCountDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => StockCountLineInputDto)
  items: StockCountLineInputDto[];
}

export class ApproveStockCountDto {
  /** Motivo con el que quedan los ajustes. Por defecto CONTEO. */
  @IsOptional()
  @ApiProperty({ enum: StockAdjustmentReason, required: false })
  @IsEnum(StockAdjustmentReason)
  reasonType?: StockAdjustmentReason;
}

export class StockCountsQueryDto extends PageQueryDto {
  @IsOptional()
  @ApiProperty({ enum: StockCountStatus, required: false })
  @IsEnum(StockCountStatus)
  status?: StockCountStatus;
}

export class StockCountSummaryDto {
  /** Productos en el conteo. */
  products: number;
  /** Productos ya contados. */
  counted: number;
  /** Productos sin contar todavía. */
  pending: number;
  /** Contados cuya cantidad no coincide con la del sistema. */
  withDifference: number;
  /** Valor (a costo) de lo que falta; positivo. */
  shortageValue: number;
  /** Valor (a costo) de lo que sobra; positivo. */
  surplusValue: number;
}

export class StockCountDto {
  id: string;
  @ApiProperty({ enum: StockCountStatus })
  status: StockCountStatus;
  name: string | null;
  note: string | null;
  createdByName: string | null;
  createdAt: Date;
  closedAt: Date | null;
  closedByName: string | null;
  summary: StockCountSummaryDto;
}

export class StockCountItemDto {
  productId: string;
  productName: string;
  code: string | null;
  unit: ProductUnitDto;
  /** Stock del sistema cuando se inició el conteo. */
  expectedStock: number;
  /** Lo contado; null = sin contar. */
  countedStock: number | null;
  /** Contado − teórico; null si no se contó. */
  difference: number | null;
  /** Costo promedio al iniciar el conteo. */
  unitCost: number | null;
  /** Diferencia valorada a costo; null si no se contó. */
  differenceValue: number | null;
  /** Stock que se aplicó al aprobar (null si no se ajustó). */
  appliedDelta: number | null;
}

export class StockCountDetailDto extends StockCountDto {
  items: StockCountItemDto[];
}
