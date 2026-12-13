import { ApiProperty } from '@nestjs/swagger';
import { ProductCategory } from '../../generated/prisma/enums.js';

export class InventoryImportIssueDto {
  /** Fila del Excel; 0 = problema general del archivo. */
  row: number;
  /** Título de la columna, si aplica. */
  column: string | null;
  message: string;
}

export class InventoryImportItemDto {
  /** Fila del Excel. */
  row: number;
  /** Código final (el del Excel o el generado). */
  code: string;
  name: string;
  @ApiProperty({ enum: ProductCategory })
  category: ProductCategory;
  /** Abreviatura de la unidad (und, kg…). */
  unit: string;
  price: number;
  cost: number | null;
  /** null = sin control de stock. */
  quantity: number | null;
  minStock: number | null;
}

export class InventoryImportPreviewDto {
  /** true = sin errores: se puede confirmar la carga. */
  valid: boolean;
  /** Productos que trae el archivo (filas con datos). */
  totalRows: number;
  /** Filas sin errores, tal como se crearían. */
  items: InventoryImportItemDto[];
  /** Errores (hasta 100); si hay alguno no se carga nada. */
  errors: InventoryImportIssueDto[];
  /** Total de errores, aunque se muestren menos. */
  errorCount: number;
  /** Productos que entran con existencias. */
  withStock: number;
  /** Suma de cantidad × costo de lo que entra. */
  totalCost: number;
}

export class InventoryImportResultDto {
  /** Productos creados. */
  created: number;
  /** Entradas de mercancía registradas (productos con cantidad). */
  entries: number;
  totalCost: number;
}
