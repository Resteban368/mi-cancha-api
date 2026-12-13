/**
 * Carga de productos nuevos desde Excel: columnas, lo que se lee de cada fila
 * y los errores que se muestran al usuario.
 */
export const IMPORT_MAX_ROWS = 500;
export const IMPORT_MAX_BYTES = 2 * 1024 * 1024;
export const IMPORT_SHEET = 'Productos';
export const IMPORT_NOTE = 'Carga desde Excel';

export type ImportColumnKey =
  | 'code'
  | 'name'
  | 'category'
  | 'unit'
  | 'price'
  | 'cost'
  | 'quantity'
  | 'minStock';

export interface ImportColumn {
  key: ImportColumnKey;
  /** Título que lleva la plantilla. */
  header: string;
  required: boolean;
  /** Otros títulos que se aceptan (ya sin tildes ni símbolos: ver normalize). */
  aliases: string[];
  help: string;
  width: number;
}

export const IMPORT_COLUMNS: ImportColumn[] = [
  {
    key: 'code',
    header: 'Código',
    required: false,
    aliases: ['codigo', 'sku', 'referencia'],
    help: 'Tu código interno. Si lo dejas vacío se genera solo (P-0001…).',
    width: 14,
  },
  {
    key: 'name',
    header: 'Nombre',
    required: true,
    aliases: ['nombre', 'producto', 'descripcion'],
    help: 'Nombre del producto (2 a 60 letras). No puede repetirse.',
    width: 34,
  },
  {
    key: 'category',
    header: 'Categoría',
    required: false,
    aliases: ['categoria', 'tipo'],
    help: 'Agua, Bebida, Hidratante, Cerveza, Snack, Comida, Alquiler u Otro. Vacío = Otro.',
    width: 16,
  },
  {
    key: 'unit',
    header: 'Unidad',
    required: false,
    aliases: ['unidad', 'unidaddepresentacion', 'presentacion', 'um'],
    help: 'Unidad de presentación (hoja Listas): und, L, kg, g… Vacío = Unidad.',
    width: 14,
  },
  {
    key: 'price',
    header: 'Precio de venta',
    required: true,
    aliases: ['preciodeventa', 'precioventa', 'precio', 'pvp'],
    help: 'Lo que cobras por cada unidad de presentación, en pesos.',
    width: 16,
  },
  {
    key: 'cost',
    header: 'Costo unitario',
    required: false,
    aliases: ['costounitario', 'costo', 'costopromedio', 'preciodecompra'],
    help: 'Lo que te cuesta cada unidad. Obligatorio si pones cantidad.',
    width: 16,
  },
  {
    key: 'quantity',
    header: 'Cantidad',
    required: false,
    aliases: ['cantidad', 'stock', 'existencias', 'saldo', 'inventario'],
    help: 'Cuánto tienes hoy (admite decimales: 2,5). Entra como entrada de mercancía.',
    width: 12,
  },
  {
    key: 'minStock',
    header: 'Stock mínimo',
    required: false,
    aliases: ['stockminimo', 'minimo', 'stockmin', 'alerta'],
    help: 'Avisar cuando queden esta cantidad o menos. Vacío = solo avisa al agotarse.',
    width: 14,
  },
];

/** Una fila del Excel tal como se leyó (sin validar). */
export interface RawImportRow {
  /** Número de fila en el Excel. */
  row: number;
  code: string;
  name: string;
  category: string;
  unit: string;
  /** null = celda vacía; NaN = no es un número. */
  price: number | null;
  cost: number | null;
  quantity: number | null;
  minStock: number | null;
}

export interface ImportIssue {
  /** Fila del Excel; 0 = problema general del archivo. */
  row: number;
  /** Título de la columna, si aplica. */
  column: string | null;
  message: string;
}

/** Quita tildes, mayúsculas y todo lo que no sea letra o número. */
export function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}
