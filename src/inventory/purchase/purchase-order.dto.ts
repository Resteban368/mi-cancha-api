import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsISO8601,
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
import { PurchaseOrderStatus } from '../../generated/prisma/enums.js';
import { ProductUnitDto } from '../../sales/dto/sale.dto.js';
import { MAX_STOCK } from '../dto/inventory.dto.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class PurchaseOrderLineDto {
  @IsUUID()
  productId: string;

  /** Cantidad que se pide, en la unidad del producto. @example 24 */
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(MAX_STOCK)
  quantity: number;

  /** Costo pactado por unidad. @example 3200 */
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100_000_000)
  unitCost: number;
}

export class SavePurchaseOrderDto {
  @IsOptional()
  @IsUUID()
  supplierId?: string;

  /** Fecha esperada de llegada. @example 2026-12-24 */
  @IsOptional()
  @IsISO8601()
  expectedAt?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(300)
  note?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => PurchaseOrderLineDto)
  items: PurchaseOrderLineDto[];
}

export class ReceiveLineDto {
  @IsUUID()
  productId: string;

  /** Cantidad que llegó ahora (no puede pasar de lo pendiente). @example 12 */
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(MAX_STOCK)
  quantity: number;

  /** Costo real por unidad si cambió; sin enviarlo se usa el de la orden. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100_000_000)
  unitCost?: number;
}

export class ReceivePurchaseOrderDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ReceiveLineDto)
  items: ReceiveLineDto[];

  /** Nota de la recepción (ej. número de factura). */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  note?: string;
}

export class PurchaseOrdersQueryDto extends PageQueryDto {
  @IsOptional()
  @ApiProperty({ enum: PurchaseOrderStatus, required: false })
  @IsEnum(PurchaseOrderStatus)
  status?: PurchaseOrderStatus;
}

export class PurchaseOrderSummaryDto {
  /** Productos distintos en la orden. */
  lines: number;
  orderedUnits: number;
  receivedUnits: number;
  /** Valor de lo pedido (cantidad × costo pactado). */
  total: number;
  /** Valor de lo que ya llegó, a costo pactado. */
  receivedValue: number;
}

export class PurchaseOrderDto {
  id: string;
  /** Consecutivo por negocio (Orden #N). */
  number: number;
  @ApiProperty({ enum: PurchaseOrderStatus })
  status: PurchaseOrderStatus;
  supplierId: string | null;
  supplierName: string | null;
  note: string | null;
  expectedAt: Date | null;
  createdByName: string | null;
  createdAt: Date;
  closedAt: Date | null;
  summary: PurchaseOrderSummaryDto;
}

export class PurchaseOrderItemDto {
  productId: string;
  productName: string;
  code: string | null;
  unit: ProductUnitDto;
  quantity: number;
  unitCost: number;
  receivedQuantity: number;
  pendingQuantity: number;
  lineTotal: number;
}

export class PurchaseOrderDetailDto extends PurchaseOrderDto {
  items: PurchaseOrderItemDto[];
}

export class PurchaseSuggestionDto {
  productId: string;
  productName: string;
  code: string | null;
  unit: ProductUnitDto;
  stock: number;
  minStock: number;
  /** Lo que ya está pedido en órdenes abiertas y falta por llegar. */
  onOrder: number;
  /** Para llegar al doble del mínimo, descontando lo que ya está pedido. */
  suggestedQuantity: number;
  /** Costo promedio actual, como referencia. */
  unitCost: number | null;
  /** Proveedor de la última entrada del producto. */
  supplierId: string | null;
  supplierName: string | null;
}
