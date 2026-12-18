import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsISO8601,
  IsNumber,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  REPORT_FORMATS,
  REPORT_TYPES,
  type InventoryReportFormat,
  type InventoryReportType,
} from '../report/inventory-report.model.js';
import { PageQueryDto } from '../../common/dto/page.dto.js';
import { ProductUnitDto } from '../../sales/dto/sale.dto.js';
import {
  ProductCategory,
  StockAdjustmentReason,
  StockMovementType,
} from '../../generated/prisma/enums.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export const MAX_STOCK = 100_000;

export class StockEntryDto {
  @IsUUID()
  productId: string;

  /** Cantidad que entra, en la unidad de presentación del producto. @example 24 */
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(MAX_STOCK)
  quantity: number;

  /** Costo por unidad: recalcula el costo promedio ponderado del producto. @example 3200 */
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100_000_000)
  unitCost: number;

  @IsOptional()
  @IsUUID()
  supplierId?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  note?: string;
}

export class StockAdjustmentDto {
  @IsUUID()
  productId: string;

  /** Cantidad que hay de verdad (conteo físico), en la unidad del producto. @example 18 */
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(MAX_STOCK)
  stock: number;

  /** Motivo del ajuste; sin enviarlo se toma CONTEO (compatibilidad). @example ROTURA */
  @IsOptional()
  @ApiProperty({ enum: StockAdjustmentReason, required: false })
  @IsEnum(StockAdjustmentReason)
  reasonType?: StockAdjustmentReason;

  /** Detalle libre del ajuste. @example Conteo físico */
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  reason: string;
}

export class StockMovementsQueryDto extends PageQueryDto {
  @IsOptional()
  @IsUUID()
  productId?: string;
}

export class InventoryItemDto {
  id: string;
  /** Código interno (SKU). */
  code: string | null;
  /** Unidad de presentación. */
  unit: ProductUnitDto;
  name: string;
  @ApiProperty({ enum: ProductCategory })
  category: ProductCategory;
  price: number;
  trackStock: boolean;
  stock: number;
  minStock: number | null;
  lowStock: boolean;
}

export class InventoryDto {
  /** Productos activos, por nombre (con y sin control de stock). */
  @ApiProperty({ type: [InventoryItemDto] })
  items: InventoryItemDto[];
  /** Con control de stock. */
  tracked: number;
  /** Con stock bajo (en el mínimo o por debajo, con existencias). */
  low: number;
  /** Agotados (0 unidades). */
  out: number;
}

export class StockMovementDto {
  id: string;
  productId: string;
  productName: string;
  @ApiProperty({ enum: StockMovementType })
  type: StockMovementType;
  /** Motivo del ajuste (solo AJUSTE; null en los antiguos). */
  @ApiProperty({ enum: StockAdjustmentReason, nullable: true })
  reason: StockAdjustmentReason | null;
  /** Unidades que entran (+) o salen (−). */
  quantity: number;
  stockAfter: number;
  unitCost: number | null;
  supplierName: string | null;
  note: string | null;
  createdByName: string | null;
  createdAt: Date;
}

export class InventoryVariationQueryDto {
  /** Inicio del rango (incluido). @example 2026-11-01 */
  @IsISO8601()
  from: string;

  /** Fin del rango (incluido). @example 2026-11-30 */
  @IsISO8601()
  to: string;

  @IsOptional()
  @IsUUID()
  productId?: string;
}

export class InventoryVariationItemDto {
  productId: string;
  productName: string;
  @ApiProperty({ enum: ProductCategory })
  category: ProductCategory;
  /** Existencias justo antes del inicio del rango. */
  initialStock: number;
  /** Unidades que entraron (compras) en el rango. */
  entries: number;
  /** Unidades vendidas en el rango (siempre positivo). */
  sales: number;
  /** Ajustes por conteo físico en el rango (positivo o negativo). */
  adjustments: number;
  /** Unidades devueltas al stock por anulación de ventas. */
  cancellations: number;
  /** Existencias al final del rango. */
  finalStock: number;
}

export class InventoryVariationDto {
  from: string;
  to: string;
  @ApiProperty({ type: [InventoryVariationItemDto] })
  items: InventoryVariationItemDto[];
}

export class InventoryValuationItemDto {
  productId: string;
  productName: string;
  @ApiProperty({ enum: ProductCategory })
  category: ProductCategory;
  stock: number;
  /** Costo promedio ponderado por unidad (null = sin entradas registradas). */
  avgCost: number | null;
  /** stock × avgCost (0 sin costo registrado). */
  costValue: number;
  price: number;
  /** stock × price. */
  saleValue: number;
}

export class InventoryValuationCategoryDto {
  @ApiProperty({ enum: ProductCategory })
  category: ProductCategory;
  costValue: number;
  saleValue: number;
  @ApiProperty({ type: [InventoryValuationItemDto] })
  items: InventoryValuationItemDto[];
}

export class InventoryValuationDto {
  @ApiProperty({ type: [InventoryValuationCategoryDto] })
  categories: InventoryValuationCategoryDto[];
  totalCostValue: number;
  totalSaleValue: number;
}

export class InventoryReportQueryDto {
  /** balance = saldo (cuánto hay); valuation = valoración (cuánto cuesta). */
  @ApiProperty({ enum: REPORT_TYPES })
  @IsIn(REPORT_TYPES)
  type: InventoryReportType;

  /** Por defecto pdf. */
  @ApiProperty({ enum: REPORT_FORMATS, required: false })
  @IsOptional()
  @IsIn(REPORT_FORMATS)
  format: InventoryReportFormat = 'pdf';

  /** Solo en valoración: suma precio de venta y valor total a precio de venta. */
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  includeSalePrice: boolean = false;
}
