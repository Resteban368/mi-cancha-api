import { BadRequestException, ConflictException } from '@nestjs/common';
import ExcelJS from 'exceljs';
import {
  createPrismaMock,
  PrismaMock,
} from '../../../test/support/prisma-mock.js';
import type { BusinessesService } from '../../businesses/businesses.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { RawImportRow } from './inventory-import.model.js';
import {
  parseInventoryWorkbook,
  number,
  text,
} from './inventory-import.parser.js';
import {
  InventoryImportService,
  validateRows,
} from './inventory-import.service.js';

type Cell = string | number | null;

/** Excel en memoria: [títulos, ...filas]. */
async function workbookOf(
  rows: Cell[][],
  sheetName = 'Productos',
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(sheetName);
  rows.forEach((row) => sheet.addRow(row));
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

const HEADERS = [
  'Código',
  'Nombre',
  'Categoría',
  'Unidad',
  'Precio de venta',
  'Costo unitario',
  'Cantidad',
  'Stock mínimo',
];

const units = [
  { id: 'u-und', code: 'UNIDAD', name: 'Unidad', abbreviation: 'und' },
  { id: 'u-kg', code: 'KILOGRAMO', name: 'Kilogramo', abbreviation: 'kg' },
  { id: 'u-l', code: 'LITRO', name: 'Litro', abbreviation: 'L' },
];

const ctx = (over: Partial<Parameters<typeof validateRows>[1]> = {}) => ({
  units,
  existingNames: new Set<string>(),
  existingCodes: new Set<string>(),
  existingCount: 0,
  ...over,
});

const row = (over: Partial<RawImportRow> = {}): RawImportRow => ({
  row: 2,
  code: '',
  name: 'Agua 600 ml',
  category: '',
  unit: '',
  price: 2500,
  cost: null,
  quantity: null,
  minStock: null,
  ...over,
});

describe('celdas', () => {
  it('texto de cualquier tipo de celda', () => {
    expect(text('  hola ')).toBe('hola');
    expect(text(12)).toBe('12');
    expect(text(null)).toBe('');
    expect(text({ richText: [{ text: 'a' }, { text: 'b' }] })).toBe('ab');
    expect(text({ formula: 'A1', result: 7 })).toBe('7');
  });

  it('números con coma, punto, miles y símbolos', () => {
    expect(number(2.5)).toBe(2.5);
    expect(number('2,5')).toBe(2.5);
    expect(number('2.5')).toBe(2.5);
    expect(number('$ 1.500')).toBe(1500);
    expect(number('1.500,50')).toBe(1500.5);
    expect(number('')).toBeNull();
    expect(number(null)).toBeNull();
    expect(number('abc')).toBeNaN();
  });
});

describe('parseInventoryWorkbook', () => {
  it('lee las filas con datos y salta las vacías', async () => {
    const rows = await parseInventoryWorkbook(
      await workbookOf([
        HEADERS,
        ['AGU-1', 'Agua', 'Agua', 'und', 2500, 1200, 24, 6],
        [null, null, null, null, null, null, null, null],
        [null, 'Hielo', null, 'kg', '3.000', '1.800,5', '12,5', null],
      ]),
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      row: 2,
      code: 'AGU-1',
      name: 'Agua',
      price: 2500,
      quantity: 24,
    });
    expect(rows[1]).toMatchObject({
      row: 4,
      name: 'Hielo',
      price: 3000,
      cost: 1800.5,
      quantity: 12.5,
      minStock: null,
    });
  });

  it('acepta los títulos en otro orden, con otros nombres y bajo un encabezado', async () => {
    const rows = await parseInventoryWorkbook(
      await workbookOf([
        ['Inventario de la sede norte'],
        ['PRECIO', 'producto', 'STOCK'],
        [2500, 'Agua', 10],
      ]),
    );
    expect(rows).toEqual([
      expect.objectContaining({
        row: 3,
        name: 'Agua',
        price: 2500,
        quantity: 10,
      }),
    ]);
  });

  it('usa la hoja "Productos" aunque no sea la primera', async () => {
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet('Otra').addRow(['nada']);
    const sheet = workbook.addWorksheet('Productos');
    sheet.addRow(['Nombre', 'Precio de venta']);
    sheet.addRow(['Agua', 2500]);
    const rows = await parseInventoryWorkbook(
      Buffer.from(await workbook.xlsx.writeBuffer()),
    );
    expect(rows).toHaveLength(1);
  });

  it('sin los títulos pide usar la plantilla', async () => {
    await expect(
      parseInventoryWorkbook(
        await workbookOf([
          ['a', 'b'],
          [1, 2],
        ]),
      ),
    ).rejects.toThrow(/plantilla/);
  });

  it('un archivo que no es Excel da un error claro', async () => {
    await expect(
      parseInventoryWorkbook(Buffer.from('PK-no-es-un-zip-valido')),
    ).rejects.toThrow(BadRequestException);
  });

  it('rechaza más de 500 filas', async () => {
    const data: Cell[][] = [HEADERS];
    for (let i = 0; i < 501; i++) data.push([null, `P${i}`, null, null, 1]);
    await expect(
      parseInventoryWorkbook(await workbookOf(data)),
    ).rejects.toThrow(/más de 500/);
  });
});

describe('validateRows', () => {
  it('una fila completa queda lista, con unidad y categoría resueltas', () => {
    const result = validateRows(
      [
        row({
          code: 'hie-5',
          name: 'Hielo',
          category: 'otro',
          unit: 'Kilogramo',
          cost: 1800,
          quantity: 12.5,
          minStock: 4,
          price: 3000,
        }),
      ],
      ctx(),
    );
    expect(result.issues).toEqual([]);
    expect(result.rows[0]).toMatchObject({
      unitId: 'u-kg',
      item: {
        code: 'HIE-5',
        category: 'OTRO',
        unit: 'kg',
        quantity: 12.5,
        cost: 1800,
      },
    });
  });

  it('unidad y categoría vacías: Unidad y Otro', () => {
    const [{ item, unitId }] = validateRows([row()], ctx()).rows;
    expect(unitId).toBe('u-und');
    expect(item).toMatchObject({ unit: 'und', category: 'OTRO' });
  });

  it('la unidad se reconoce por abreviatura, código o nombre, sin importar tildes ni mayúsculas', () => {
    for (const unit of ['L', 'l', 'LITRO', 'litro']) {
      expect(validateRows([row({ unit })], ctx()).rows[0].unitId).toBe('u-l');
    }
  });

  it('genera códigos P-0001… sin pisar los que ya hay ni los del archivo', () => {
    const result = validateRows(
      [
        row({ row: 2, name: 'A' + 'a' }),
        row({ row: 3, name: 'Bb', code: 'P-0003' }),
        row({ row: 4, name: 'Cc' }),
      ],
      ctx({ existingCodes: new Set(['P-0001']) }),
    );
    expect(result.rows.map((r) => r.item.code)).toEqual([
      'P-0004',
      'P-0003',
      'P-0005',
    ]);
  });

  it('solo crea: un nombre o código que ya existe es error', () => {
    const result = validateRows(
      [row({ name: 'AGUA 600 ML', code: 'agu-1' })],
      ctx({
        existingNames: new Set(['agua 600 ml']),
        existingCodes: new Set(['AGU-1']),
      }),
    );
    expect(result.rows).toEqual([]);
    expect(result.issues.map((i) => i.column)).toEqual(['Nombre', 'Código']);
  });

  it('repetidos dentro del archivo dicen en qué fila ya estaban', () => {
    const result = validateRows(
      [
        row({ row: 2, name: 'Agua', code: 'A1' }),
        row({ row: 5, name: 'agua', code: 'a1' }),
      ],
      ctx(),
    );
    expect(result.issues.map((i) => i.message)).toEqual([
      expect.stringContaining('fila 2'),
      expect.stringContaining('fila 2'),
    ]);
    expect(result.issues.every((i) => i.row === 5)).toBe(true);
  });

  it('cantidad sin costo es error; sin cantidad el costo es opcional', () => {
    const bad = validateRows([row({ quantity: 5 })], ctx());
    expect(bad.issues).toEqual([
      expect.objectContaining({ column: 'Costo unitario' }),
    ]);
    expect(validateRows([row({ quantity: 0 })], ctx()).issues).toEqual([]);
    expect(validateRows([row()], ctx()).issues).toEqual([]);
  });

  it('valida números, límites y decimales', () => {
    const result = validateRows(
      [
        row({ row: 2, name: 'Aa', price: null }),
        row({ row: 3, name: 'Bb', price: Number.NaN }),
        row({ row: 4, name: 'Cc', price: -1 }),
        row({ row: 5, name: 'Dd', price: 1.234 }),
        row({ row: 6, name: 'Ee', quantity: 0.1234, cost: 1 }),
        row({ row: 7, name: 'Ff', minStock: 999_999_999 }),
      ],
      ctx(),
    );
    expect(result.issues.map((i) => `${i.row}:${i.column}`)).toEqual([
      '2:Precio de venta',
      '3:Precio de venta',
      '4:Precio de venta',
      '5:Precio de venta',
      '6:Cantidad',
      '7:Stock mínimo',
    ]);
  });

  it('categoría, unidad, nombre y código inválidos', () => {
    const result = validateRows(
      [
        row({ row: 2, name: ' ', category: 'Ropa' }),
        row({ row: 3, name: 'Bb', unit: 'furlong', code: 'a b' }),
        row({ row: 4, name: 'x'.repeat(61) }),
      ],
      ctx(),
    );
    expect(result.issues.map((i) => `${i.row}:${i.column}`)).toEqual([
      '2:Nombre',
      '2:Categoría',
      '3:Código',
      '3:Unidad',
      '4:Nombre',
    ]);
  });

  it('respeta el máximo de productos del negocio', () => {
    const result = validateRows([row()], ctx({ existingCount: 200 }));
    expect(result.issues[0]).toMatchObject({ row: 0 });
    expect(result.issues[0].message).toContain('200');
  });

  it('un archivo sin filas es un error', () => {
    expect(validateRows([], ctx()).issues[0].message).toContain('no tiene');
  });
});

describe('InventoryImportService', () => {
  let prisma: PrismaMock;
  let service: InventoryImportService;

  const file = async (rows: Cell[][]) => {
    const buffer = await workbookOf(rows);
    return { buffer, size: buffer.length };
  };

  beforeEach(() => {
    prisma = createPrismaMock();
    prisma.presentationUnit.findMany.mockResolvedValue(units);
    prisma.product.findMany.mockResolvedValue([
      { name: 'Cerveza Poker', code: 'P-0001' },
    ]);
    prisma.user.findUnique.mockResolvedValue({ displayName: 'Esteban' });
    prisma.product.createMany.mockResolvedValue({ count: 2 });
    prisma.stockMovement.createMany.mockResolvedValue({ count: 1 });
    service = new InventoryImportService(
      prisma as unknown as PrismaService,
      {
        requireSalesModule: vi.fn().mockResolvedValue('biz-1'),
      } as unknown as BusinessesService,
    );
  });

  const good = [
    HEADERS,
    ['', 'Agua', 'Agua', 'und', 2500, 1200, 24, 6],
    ['HIE-5', 'Hielo', '', 'kg', 3000, 1800, 12.5, ''],
    ['', 'Petos', 'Alquiler', '', 5000, '', '', ''],
  ];

  it('la vista previa no guarda nada', async () => {
    const preview = await service.preview('owner-1', await file(good));

    expect(preview).toMatchObject({
      valid: true,
      totalRows: 3,
      errorCount: 0,
      withStock: 2,
      // 24 × 1200 + 12,5 × 1800
      totalCost: 51_300,
    });
    expect(preview.items.map((i) => i.code)).toEqual([
      'P-0002',
      'HIE-5',
      'P-0003',
    ]);
    expect(prisma.product.createMany).not.toHaveBeenCalled();
  });

  it('la vista previa lista los errores sin lanzar', async () => {
    const preview = await service.preview(
      'owner-1',
      await file([HEADERS, ['', 'Cerveza Poker', '', '', 4000]]),
    );
    expect(preview.valid).toBe(false);
    expect(preview.errorCount).toBe(1);
    expect(preview.items).toEqual([]);
    expect(preview.errors[0]).toMatchObject({ row: 2, column: 'Nombre' });
  });

  it('cargar crea los productos y una entrada por cada uno con cantidad', async () => {
    const result = await service.commit('owner-1', await file(good));

    expect(result).toEqual({ created: 3, entries: 2, totalCost: 51_300 });
    const products = prisma.product.createMany.mock.calls[0][0].data;
    expect(products).toHaveLength(3);
    expect(products[0]).toMatchObject({
      businessId: 'biz-1',
      code: 'P-0002',
      unitId: 'u-und',
      category: 'AGUA',
      price: 2500,
      trackStock: true,
      stock: 24,
      minStock: 6,
      avgCost: 1200,
    });
    // Sin cantidad ni mínimo: solo catálogo, sin control de stock.
    expect(products[2]).toMatchObject({
      trackStock: false,
      stock: 0,
      avgCost: null,
    });
    const movements = prisma.stockMovement.createMany.mock.calls[0][0].data;
    expect(movements).toHaveLength(2);
    expect(movements[1]).toMatchObject({
      type: 'ENTRADA',
      quantity: 12.5,
      stockAfter: 12.5,
      unitCost: 1800,
      note: 'Carga desde Excel',
      createdByName: 'Esteban',
      productId: products[1].id,
    });
  });

  it('con un solo error no se guarda ninguna fila', async () => {
    const bad = [...good, ['', 'Cerveza Poker', '', '', 4000]];
    await expect(
      service.commit('owner-1', await file(bad)),
    ).rejects.toMatchObject({
      response: { code: 'IMPORT_INVALID', errors: [{ row: 5 }] },
    });
    expect(prisma.product.createMany).not.toHaveBeenCalled();
    expect(prisma.stockMovement.createMany).not.toHaveBeenCalled();
  });

  it('si alguien creó el mismo nombre en medio, responde conflicto', async () => {
    prisma.product.createMany.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'x',
      }),
    );
    await expect(service.commit('owner-1', await file(good))).rejects.toThrow(
      ConflictException,
    );
  });

  it('sin archivo, o que no es Excel, o muy grande: 400', async () => {
    await expect(service.preview('owner-1', undefined)).rejects.toThrow(
      'Adjunta',
    );
    await expect(
      service.preview('owner-1', { buffer: Buffer.from('a,b\n1,2'), size: 7 }),
    ).rejects.toThrow('no es un Excel');
    await expect(
      service.preview('owner-1', {
        buffer: Buffer.from('PK'),
        size: 3 * 1024 * 1024,
      }),
    ).rejects.toThrow('2 MB');
  });

  it('la plantilla trae las hojas, los títulos y las listas', async () => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load((await service.template()) as never);
    expect(workbook.worksheets.map((s) => s.name)).toEqual([
      'Productos',
      'Listas',
      'Instrucciones',
    ]);
    const head = workbook.getWorksheet('Productos')!.getRow(1);
    expect(head.getCell(2).value).toBe('Nombre *');
    expect(head.getCell(5).value).toBe('Precio de venta *');
    const lists = workbook.getWorksheet('Listas')!;
    expect(lists.getCell(2, 2).value).toBe('und');
    // Sin filas de datos: si la suben vacía no se carga ejemplo alguno.
    expect(
      workbook.getWorksheet('Productos')!.getRow(2).getCell(2).value,
    ).toBeNull();
  });

  it('la plantilla vacía vuelve a leerse con el parser', async () => {
    await expect(
      parseInventoryWorkbook(await service.template()),
    ).resolves.toEqual([]);
  });
});
