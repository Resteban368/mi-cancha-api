import { BadRequestException } from '@nestjs/common';
import ExcelJS from 'exceljs';
import {
  IMPORT_COLUMNS,
  IMPORT_MAX_ROWS,
  IMPORT_SHEET,
  normalize,
  type ImportColumnKey,
  type RawImportRow,
} from './inventory-import.model.js';

/** Filas donde se busca la de los títulos (por si hay un encabezado arriba). */
const HEADER_SEARCH_ROWS = 10;

/**
 * Lee el Excel y devuelve sus filas sin validar. Busca la hoja "Productos" (o
 * la primera) y la fila de títulos; acepta los títulos en cualquier orden.
 */
export async function parseInventoryWorkbook(
  buffer: Buffer,
): Promise<RawImportRow[]> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as never);
  } catch {
    throw new BadRequestException(
      'No pudimos leer el archivo. Usa la plantilla de Mi Cancha (.xlsx).',
    );
  }
  const sheet =
    workbook.getWorksheet(IMPORT_SHEET) ??
    workbook.worksheets.find((s) => s.state === 'visible') ??
    workbook.worksheets[0];
  if (!sheet) throw new BadRequestException('El archivo no tiene hojas.');

  const { headerRow, columns } = findHeader(sheet);
  const rows: RawImportRow[] = [];
  for (let n = headerRow + 1; n <= sheet.rowCount; n++) {
    const row = sheet.getRow(n);
    const cell = (key: ImportColumnKey) => {
      const col = columns.get(key);
      return col === undefined ? null : row.getCell(col).value;
    };
    const parsed: RawImportRow = {
      row: n,
      code: text(cell('code')),
      name: text(cell('name')),
      category: text(cell('category')),
      unit: text(cell('unit')),
      price: number(cell('price')),
      cost: number(cell('cost')),
      quantity: number(cell('quantity')),
      minStock: number(cell('minStock')),
    };
    if (isBlank(parsed)) continue;
    rows.push(parsed);
    if (rows.length > IMPORT_MAX_ROWS) {
      throw new BadRequestException(
        `El archivo tiene más de ${IMPORT_MAX_ROWS} productos. Divídelo en varios.`,
      );
    }
  }
  return rows;
}

function findHeader(sheet: ExcelJS.Worksheet) {
  const known = new Map<string, ImportColumnKey>();
  for (const column of IMPORT_COLUMNS) {
    known.set(normalize(column.header), column.key);
    for (const alias of column.aliases) known.set(alias, column.key);
  }
  const last = Math.min(HEADER_SEARCH_ROWS, Math.max(sheet.rowCount, 1));
  for (let n = 1; n <= last; n++) {
    const columns = new Map<ImportColumnKey, number>();
    sheet.getRow(n).eachCell({ includeEmpty: false }, (cell, col) => {
      const key = known.get(normalize(text(cell.value)));
      if (key && !columns.has(key)) columns.set(key, col);
    });
    if (columns.has('name') && columns.has('price')) {
      return { headerRow: n, columns };
    }
  }
  throw new BadRequestException(
    'No encontramos los títulos "Nombre" y "Precio de venta". Descarga la plantilla y úsala tal cual.',
  );
}

function isBlank(row: RawImportRow): boolean {
  return (
    !row.code &&
    !row.name &&
    !row.category &&
    !row.unit &&
    row.price === null &&
    row.cost === null &&
    row.quantity === null &&
    row.minStock === null
  );
}

/** Texto de una celda, sea cual sea su tipo (texto, número, fórmula, enlace). */
export function text(value: ExcelJS.CellValue | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if ('richText' in value) {
    return value.richText
      .map((part) => part.text)
      .join('')
      .trim();
  }
  if ('result' in value) return text(value.result as ExcelJS.CellValue);
  if ('text' in value) return text(value.text as ExcelJS.CellValue);
  return '';
}

/**
 * Número de una celda: null si está vacía, NaN si no es un número. Acepta
 * "2,5", "2.5", "$ 1.500" y "1.500,50" (el punto de miles y la coma decimal
 * de Colombia).
 */
export function number(value: ExcelJS.CellValue | undefined): number | null {
  if (typeof value === 'number') return value;
  const raw = text(value).replace(/[\s$]/g, '');
  if (raw === '') return null;
  const clean = /^\d{1,3}(\.\d{3})+(,\d+)?$/.test(raw)
    ? raw.replace(/\./g, '').replace(',', '.')
    : raw.replace(',', '.');
  return /^-?\d+(\.\d+)?$/.test(clean) ? Number(clean) : Number.NaN;
}
