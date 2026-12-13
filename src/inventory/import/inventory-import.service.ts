import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import ExcelJS from 'exceljs';
import { BusinessesService } from '../../businesses/businesses.service.js';
import { round3 } from '../../common/utils/quantity.js';
import { Prisma } from '../../generated/prisma/client.js';
import {
  ProductCategory,
  StockMovementType,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  MAX_PRODUCTS,
  PRODUCT_CODE_PATTERN,
} from '../../sales/dto/sale.dto.js';
import { MAX_STOCK } from '../dto/inventory.dto.js';
import {
  InventoryImportItemDto,
  InventoryImportPreviewDto,
  InventoryImportResultDto,
} from './inventory-import.dto.js';
import {
  IMPORT_COLUMNS,
  IMPORT_MAX_BYTES,
  IMPORT_MAX_ROWS,
  IMPORT_NOTE,
  IMPORT_SHEET,
  normalize,
  type ImportIssue,
  type RawImportRow,
} from './inventory-import.model.js';
import { parseInventoryWorkbook } from './inventory-import.parser.js';

export interface UploadedSheet {
  buffer: Buffer;
  size: number;
}

const MAX_ERRORS_SHOWN = 100;
const MAX_PRICE = 100_000_000;
const DEFAULT_UNIT_CODE = 'UNIDAD';

interface UnitRef {
  id: string;
  abbreviation: string;
}

interface ValidatedRow {
  item: InventoryImportItemDto;
  unitId: string;
}

interface Validation {
  totalRows: number;
  rows: ValidatedRow[];
  issues: ImportIssue[];
}

/**
 * Carga de productos nuevos desde Excel. Solo crea: un nombre o código que ya
 * existe es un error. Lo que trae cantidad entra como una entrada de mercancía
 * (con su costo), igual que una compra. Todo o nada: con un error no se guarda
 * ninguna fila.
 */
@Injectable()
export class InventoryImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly businesses: BusinessesService,
  ) {}

  async preview(
    ownerId: string,
    file: UploadedSheet | undefined,
  ): Promise<InventoryImportPreviewDto> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const result = await this.validate(businessId, file);
    return toPreview(result);
  }

  async commit(
    ownerId: string,
    file: UploadedSheet | undefined,
  ): Promise<InventoryImportResultDto> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const result = await this.validate(businessId, file);
    if (result.issues.length > 0) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        code: 'IMPORT_INVALID',
        message: `El archivo tiene ${result.issues.length} ${
          result.issues.length === 1 ? 'error' : 'errores'
        }: corrígelos y vuelve a subirlo.`,
        errors: result.issues.slice(0, MAX_ERRORS_SHOWN),
      });
    }

    const actor = await this.prisma.user.findUnique({
      where: { id: ownerId },
      select: { displayName: true },
    });
    const products: Prisma.ProductCreateManyInput[] = [];
    const movements: Prisma.StockMovementCreateManyInput[] = [];
    for (const { item, unitId } of result.rows) {
      const id = randomUUID();
      const tracked = item.quantity !== null || item.minStock !== null;
      products.push({
        id,
        businessId,
        code: item.code,
        unitId,
        name: item.name,
        category: item.category,
        price: item.price,
        trackStock: tracked,
        stock: item.quantity ?? 0,
        minStock: item.minStock,
        avgCost: item.quantity ? item.cost : null,
      });
      if (item.quantity) {
        movements.push({
          businessId,
          productId: id,
          type: StockMovementType.ENTRADA,
          quantity: item.quantity,
          stockAfter: item.quantity,
          unitCost: item.cost,
          note: IMPORT_NOTE,
          createdById: ownerId,
          createdByName: actor?.displayName ?? null,
        });
      }
    }
    try {
      await this.prisma.$transaction([
        this.prisma.product.createMany({ data: products }),
        this.prisma.stockMovement.createMany({ data: movements }),
      ]);
    } catch (error) {
      // Alguien creó el mismo nombre o código entre la vista previa y ahora.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'Mientras cargabas el archivo se creó un producto con el mismo nombre o código. Vuelve a subirlo.',
        );
      }
      throw error;
    }
    return {
      created: products.length,
      entries: movements.length,
      totalCost: totalCostOf(result.rows.map((r) => r.item)),
    };
  }

  /** Plantilla de Excel: títulos, listas desplegables e instrucciones. */
  async template(): Promise<Buffer> {
    const units = await this.prisma.presentationUnit.findMany({
      where: { active: true },
      select: { name: true, abbreviation: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    return renderTemplate(units);
  }

  private async validate(
    businessId: string,
    file: UploadedSheet | undefined,
  ): Promise<Validation> {
    if (!file?.buffer?.length) {
      throw new BadRequestException(
        'Adjunta el archivo de Excel (.xlsx) en el campo "file".',
      );
    }
    if (file.size > IMPORT_MAX_BYTES) {
      throw new BadRequestException('El archivo supera los 2 MB.');
    }
    // .xlsx es un zip: empieza con "PK".
    if (file.buffer.subarray(0, 2).toString('latin1') !== 'PK') {
      throw new BadRequestException(
        'El archivo no es un Excel (.xlsx). Si es .xls o .csv, guárdalo como .xlsx.',
      );
    }
    const raw = await parseInventoryWorkbook(file.buffer);
    const [units, existing] = await Promise.all([
      this.prisma.presentationUnit.findMany({
        where: { active: true },
        select: { id: true, code: true, name: true, abbreviation: true },
      }),
      this.prisma.product.findMany({
        where: { businessId },
        select: { name: true, code: true },
      }),
    ]);
    return validateRows(raw, {
      units,
      existingNames: new Set(existing.map((p) => p.name.toLowerCase())),
      existingCodes: new Set(
        existing.flatMap((p) => (p.code ? [p.code.toUpperCase()] : [])),
      ),
      existingCount: existing.length,
    });
  }
}

interface ValidationContext {
  units: { id: string; code: string; name: string; abbreviation: string }[];
  existingNames: Set<string>;
  existingCodes: Set<string>;
  existingCount: number;
}

/** Valida todas las filas contra el catálogo y los productos que ya existen. */
export function validateRows(
  raw: RawImportRow[],
  ctx: ValidationContext,
): Validation {
  const issues: ImportIssue[] = [];
  const unitsByKey = new Map<string, UnitRef>();
  for (const unit of ctx.units) {
    const ref = { id: unit.id, abbreviation: unit.abbreviation };
    for (const key of [unit.abbreviation, unit.code, unit.name]) {
      unitsByKey.set(normalize(key), ref);
    }
  }
  const defaultUnit = ctx.units.find((u) => u.code === DEFAULT_UNIT_CODE);

  if (raw.length === 0) {
    issues.push({
      row: 0,
      column: null,
      message: 'El archivo no tiene productos debajo de los títulos.',
    });
  }
  if (ctx.existingCount + raw.length > MAX_PRODUCTS) {
    issues.push({
      row: 0,
      column: null,
      message: `Un negocio admite hasta ${MAX_PRODUCTS} productos: tienes ${ctx.existingCount} y el archivo trae ${raw.length}.`,
    });
  }

  const seenNames = new Map<string, number>();
  const seenCodes = new Map<string, number>();
  const usedCodes = new Set(ctx.existingCodes);
  // Los códigos escritos a mano se reservan primero: los automáticos no los pisan.
  for (const row of raw) {
    if (row.code) usedCodes.add(row.code.toUpperCase());
  }
  let nextCode = lastAutoCode(usedCodes);

  const rows: ValidatedRow[] = [];
  const header = (key: string) =>
    IMPORT_COLUMNS.find((c) => c.key === key)!.header;

  for (const r of raw) {
    const before = issues.length;
    const fail = (key: string, message: string) =>
      issues.push({ row: r.row, column: header(key), message });

    // Nombre
    const name = r.name.replace(/\s+/g, ' ').trim();
    if (name.length < 2) fail('name', 'Escribe el nombre del producto.');
    else if (name.length > 60) fail('name', 'Máximo 60 caracteres.');
    else {
      const key = name.toLowerCase();
      if (ctx.existingNames.has(key)) {
        fail('name', `Ya tienes un producto llamado "${name}".`);
      } else if (seenNames.has(key)) {
        fail(
          'name',
          `"${name}" está repetido (ya aparece en la fila ${seenNames.get(key)}).`,
        );
      } else seenNames.set(key, r.row);
    }

    // Código
    let code = r.code.toUpperCase();
    if (code) {
      if (!PRODUCT_CODE_PATTERN.test(code)) {
        fail(
          'code',
          'Solo letras, números, punto, guion y guion bajo (hasta 30).',
        );
      } else if (ctx.existingCodes.has(code)) {
        fail('code', `Ya tienes un producto con el código ${code}.`);
      } else if (seenCodes.has(code)) {
        fail(
          'code',
          `El código ${code} está repetido (ya aparece en la fila ${seenCodes.get(code)}).`,
        );
      } else seenCodes.set(code, r.row);
    } else {
      do {
        nextCode += 1;
        code = `P-${String(nextCode).padStart(4, '0')}`;
      } while (usedCodes.has(code));
      usedCodes.add(code);
    }

    // Categoría
    let category: ProductCategory = ProductCategory.OTRO;
    if (r.category) {
      const found = Object.values(ProductCategory).find(
        (c) => normalize(c) === normalize(r.category),
      );
      if (found) category = found;
      else {
        fail(
          'category',
          `"${r.category}" no es una categoría. Usa: ${Object.values(ProductCategory).join(', ')}.`,
        );
      }
    }

    // Unidad
    let unit: UnitRef | undefined = defaultUnit && {
      id: defaultUnit.id,
      abbreviation: defaultUnit.abbreviation,
    };
    if (r.unit) {
      unit = unitsByKey.get(normalize(r.unit));
      if (!unit) {
        fail(
          'unit',
          `"${r.unit}" no es una unidad válida. Mira la hoja "Listas" de la plantilla.`,
        );
      }
    }

    // Números
    const price = numeric(r.price, 'price', fail, {
      required: true,
      max: MAX_PRICE,
      decimals: 2,
    });
    const cost = numeric(r.cost, 'cost', fail, {
      max: MAX_PRICE,
      decimals: 2,
    });
    const quantity = numeric(r.quantity, 'quantity', fail, {
      max: MAX_STOCK,
      decimals: 3,
    });
    const minStock = numeric(r.minStock, 'minStock', fail, {
      max: MAX_STOCK,
      decimals: 3,
    });
    if (quantity !== null && quantity > 0 && cost === null) {
      fail('cost', 'Pon el costo unitario: es obligatorio si hay cantidad.');
    }

    if (issues.length === before && unit && price !== null) {
      rows.push({
        unitId: unit.id,
        item: {
          row: r.row,
          code,
          name,
          category,
          unit: unit.abbreviation,
          price,
          cost,
          quantity: quantity === null ? null : round3(quantity),
          minStock: minStock === null ? null : round3(minStock),
        },
      });
    }
  }
  return { totalRows: raw.length, rows, issues };
}

/** Valida un número de celda; devuelve null si está vacío o es inválido. */
function numeric(
  value: number | null,
  key: string,
  fail: (key: string, message: string) => void,
  opts: { required?: boolean; max: number; decimals: number },
): number | null {
  if (value === null) {
    if (opts.required) fail(key, 'Este dato es obligatorio.');
    return null;
  }
  if (Number.isNaN(value)) {
    fail(key, 'Debe ser un número (sin letras).');
    return null;
  }
  if (value < 0) {
    fail(key, 'No puede ser negativo.');
    return null;
  }
  if (value > opts.max) {
    fail(key, `El máximo es ${opts.max.toLocaleString('es-CO')}.`);
    return null;
  }
  const scaled = value * 10 ** opts.decimals;
  if (Math.abs(scaled - Math.round(scaled)) > 1e-6) {
    fail(key, `Admite hasta ${opts.decimals} decimales.`);
    return null;
  }
  return value;
}

/** Mayor número de los códigos P-0001 en uso (0 si no hay). */
function lastAutoCode(codes: Set<string>): number {
  let last = 0;
  for (const code of codes) {
    const n = /^P-(\d+)$/.exec(code)?.[1];
    if (n) last = Math.max(last, Number(n));
  }
  return last;
}

function totalCostOf(items: InventoryImportItemDto[]): number {
  return (
    Math.round(
      items.reduce((sum, i) => sum + (i.quantity ?? 0) * (i.cost ?? 0), 0) *
        100,
    ) / 100
  );
}

function toPreview(result: Validation): InventoryImportPreviewDto {
  const items = result.rows.map((r) => r.item);
  return {
    valid: result.issues.length === 0,
    totalRows: result.totalRows,
    items,
    errors: result.issues.slice(0, MAX_ERRORS_SHOWN),
    errorCount: result.issues.length,
    withStock: items.filter((i) => i.quantity).length,
    totalCost: totalCostOf(items),
  };
}

const CATEGORY_LABELS = Object.values(ProductCategory).map(
  (c) => c.charAt(0) + c.slice(1).toLowerCase(),
);

async function renderTemplate(
  units: { name: string; abbreviation: string }[],
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Mi Cancha';

  const sheet = workbook.addWorksheet(IMPORT_SHEET, {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  sheet.columns = IMPORT_COLUMNS.map((c) => ({ key: c.key, width: c.width }));
  const head = sheet.getRow(1);
  IMPORT_COLUMNS.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    cell.value = c.required ? `${c.header} *` : c.header;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: c.required ? 'FF16A34A' : 'FF0F1B2D' },
    };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
  });
  head.height = 24;

  // Listas desplegables (hoja "Listas") y formatos, hasta el máximo de filas.
  const lists = workbook.addWorksheet('Listas');
  lists.columns = [
    { header: 'Unidad (nombre)', width: 22 },
    { header: 'Abreviatura', width: 14 },
    { header: 'Categoría', width: 16 },
  ];
  lists.getRow(1).font = { bold: true };
  units.forEach((u, i) => {
    lists.getCell(i + 2, 1).value = u.name;
    lists.getCell(i + 2, 2).value = u.abbreviation;
  });
  CATEGORY_LABELS.forEach((label, i) => {
    lists.getCell(i + 2, 3).value = label;
  });

  const unitCol = IMPORT_COLUMNS.findIndex((c) => c.key === 'unit') + 1;
  const categoryCol = IMPORT_COLUMNS.findIndex((c) => c.key === 'category') + 1;
  for (let row = 2; row <= 501; row++) {
    sheet.getCell(row, unitCol).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: [`Listas!$B$2:$B$${units.length + 1}`],
    };
    sheet.getCell(row, categoryCol).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: [`Listas!$C$2:$C$${CATEGORY_LABELS.length + 1}`],
    };
  }
  for (const key of ['price', 'cost'] as const) {
    sheet.getColumn(key).numFmt = '#,##0.##';
  }
  for (const key of ['quantity', 'minStock'] as const) {
    sheet.getColumn(key).numFmt = '#,##0.###';
  }

  const help = workbook.addWorksheet('Instrucciones');
  // El texto largo de "Qué poner" se desborda sobre las celdas vacías de la derecha.
  help.columns = [
    { width: 20 },
    { width: 14 },
    { width: 16 },
    { width: 16 },
    { width: 14 },
    { width: 16 },
    { width: 12 },
    { width: 14 },
  ];
  help.getCell('A1').value = 'Cómo cargar tus productos';
  help.getCell('A1').font = { bold: true, size: 14 };
  [
    'Llena la hoja "Productos": una fila por producto. Las columnas con * son obligatorias.',
    'Solo crea productos nuevos: si un nombre o código ya existe, el archivo se rechaza.',
    'Lo que traiga cantidad entra como entrada de mercancía, con su costo unitario.',
    'Si una fila tiene un error no se carga ninguna: la app te muestra cuáles corregir.',
    `Máximo ${IMPORT_MAX_ROWS} productos por archivo (2 MB).`,
  ].forEach((line, i) => {
    help.getCell(i + 2, 1).value = line;
  });

  const top = 9;
  ['Columna', 'Obligatoria', 'Qué poner'].forEach((title, i) => {
    help.getCell(top, i + 1).value = title;
    help.getCell(top, i + 1).font = { bold: true };
  });
  IMPORT_COLUMNS.forEach((c, i) => {
    help.getCell(top + 1 + i, 1).value = c.header;
    help.getCell(top + 1 + i, 2).value = c.required ? 'Sí' : 'No';
    help.getCell(top + 1 + i, 3).value = c.help;
  });

  const exampleTop = top + IMPORT_COLUMNS.length + 3;
  help.getCell(exampleTop - 1, 1).value = 'Ejemplo (esta hoja no se carga):';
  help.getCell(exampleTop - 1, 1).font = { bold: true };
  IMPORT_COLUMNS.forEach((c, i) => {
    help.getCell(exampleTop, i + 1).value = c.header;
    help.getCell(exampleTop, i + 1).font = { bold: true };
  });
  [
    ['AGU-600', 'Agua 600 ml', 'Agua', 'und', 2500, 1200, 24, 6],
    ['HIE-5', 'Hielo', 'Otro', 'kg', 3000, 1800, 12.5, 4],
  ].forEach((example, r) => {
    example.forEach((value, c) => {
      help.getCell(exampleTop + 1 + r, c + 1).value = value;
    });
  });

  return Buffer.from(await workbook.xlsx.writeBuffer());
}
