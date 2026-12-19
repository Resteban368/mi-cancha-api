import PDFDocument from 'pdfkit';
import {
  formatGeneratedAt,
  formatMoney,
  formatRowDate,
} from '../../payments/report/payments-report.model.js';
import {
  BRAND_GREEN,
  boldFont,
  type Column,
  columnWidths,
  drawRow,
  drawSectionTitle,
  drawTable,
  ensureRoom,
  FOOTER_SPACE,
  INK,
  logo,
  LOGO_RATIO,
  MARGIN,
  MUTED,
  regularFont,
  ROW_HEIGHT,
  TILE_BG,
} from '../../payments/report/payments-report.pdf.js';
import { CASH_METHOD } from '../cash.service.js';
import type { CashSessionDto } from '../dto/cash.dto.js';
import {
  formatQuantity,
  type CashReport,
  type CashReportPayment,
  type CashReportProduct,
} from './cash-report.model.js';

interface Line {
  label: string;
  value: string;
}

const LINE_COLUMNS: Column<Line>[] = [
  { header: 'Concepto', weight: 3, align: 'left', text: (l) => l.label },
  { header: 'Valor', weight: 2, align: 'right', text: (l) => l.value },
];

const METHOD_COLUMNS: Column<CashSessionDto['methods'][number]>[] = [
  { header: 'Método de pago', weight: 3, align: 'left', text: (m) => m.name },
  { header: 'Pagos', weight: 1, align: 'right', text: (m) => String(m.count) },
  {
    header: 'Total',
    weight: 2,
    align: 'right',
    text: (m) => formatMoney(m.amount),
  },
];

const PAYMENT_COLUMNS: Column<CashReportPayment>[] = [
  {
    header: 'Hora',
    weight: 1.3,
    align: 'left',
    text: (p) => formatRowDate(p.receivedAt),
  },
  {
    header: 'N.º',
    weight: 0.6,
    align: 'right',
    text: (p) => (p.number > 0 ? String(p.number) : ''),
  },
  { header: 'Cliente', weight: 1.8, align: 'left', text: (p) => p.customer },
  { header: 'Detalle', weight: 2.2, align: 'left', text: (p) => p.detail },
  { header: 'Concepto', weight: 1.2, align: 'left', text: (p) => p.concept },
  { header: 'Método', weight: 1.5, align: 'left', text: (p) => p.method },
  {
    header: 'Registró',
    weight: 1.4,
    align: 'left',
    text: (p) => p.registeredBy,
  },
  {
    header: 'Total',
    weight: 1.3,
    align: 'right',
    text: (p) => formatMoney(p.amount),
  },
];

const PRODUCT_COLUMNS: Column<CashReportProduct>[] = [
  { header: 'Producto', weight: 3, align: 'left', text: (p) => p.name },
  {
    header: 'Cantidad',
    weight: 1,
    align: 'right',
    text: (p) => formatQuantity(p.quantity),
  },
  {
    header: 'Total',
    weight: 1.5,
    align: 'right',
    text: (p) => formatMoney(p.amount),
  },
];

const EXPENSE_COLUMNS: Column<CashSessionDto['expenses'][number]>[] = [
  {
    header: 'Hora',
    weight: 1.3,
    align: 'left',
    text: (e) => formatRowDate(e.createdAt),
  },
  {
    header: 'Proveedor',
    weight: 2,
    align: 'left',
    text: (e) => e.supplierName,
  },
  { header: 'Concepto', weight: 2.4, align: 'left', text: (e) => e.concept },
  { header: 'Método', weight: 1.4, align: 'left', text: (e) => e.methodName },
  {
    header: 'Registró',
    weight: 1.4,
    align: 'left',
    text: (e) => e.createdByName ?? '',
  },
  {
    header: 'Estado',
    weight: 1.3,
    align: 'left',
    text: (e) => (e.voidedAt ? 'Anulado' : ''),
  },
  {
    header: 'Valor',
    weight: 1.3,
    align: 'right',
    text: (e) => formatMoney(e.amount),
  },
];

const MOVEMENT_COLUMNS: Column<CashSessionDto['movements'][number]>[] = [
  {
    header: 'Hora',
    weight: 1.3,
    align: 'left',
    text: (m) => formatRowDate(m.createdAt),
  },
  {
    header: 'Tipo',
    weight: 1,
    align: 'left',
    text: (m) => (m.type === 'INGRESO' ? 'Ingreso' : 'Retiro'),
  },
  { header: 'Motivo', weight: 3.4, align: 'left', text: (m) => m.reason },
  {
    header: 'Registró',
    weight: 1.4,
    align: 'left',
    text: (m) => m.createdByName ?? '',
  },
  {
    header: 'Estado',
    weight: 1.1,
    align: 'left',
    text: (m) => (m.voidedAt ? 'Anulado' : ''),
  },
  {
    header: 'Valor',
    weight: 1.3,
    align: 'right',
    text: (m) => formatMoney(m.amount),
  },
];

const CUT_COLUMNS: Column<CashSessionDto['cuts'][number]>[] = [
  {
    header: 'Hora',
    weight: 1.3,
    align: 'left',
    text: (c) => formatRowDate(c.createdAt),
  },
  {
    header: 'Registró',
    weight: 1.6,
    align: 'left',
    text: (c) => c.createdByName ?? '',
  },
  { header: 'Nota', weight: 2.6, align: 'left', text: (c) => c.note ?? '' },
  {
    header: 'Esperado',
    weight: 1.3,
    align: 'right',
    text: (c) => formatMoney(c.expectedCash),
  },
  {
    header: 'Contado',
    weight: 1.3,
    align: 'right',
    text: (c) => formatMoney(c.countedCash),
  },
  {
    header: 'Diferencia',
    weight: 1.3,
    align: 'right',
    text: (c) => formatMoney(c.difference),
  },
];

const sessionColumns = (
  registers?: Map<string, string>,
): Column<CashSessionDto>[] => [
  ...(registers
    ? [
        {
          header: 'Caja',
          weight: 1.3,
          align: 'left' as const,
          text: (s: CashSessionDto) => registers.get(s.id) ?? '',
        },
      ]
    : []),
  {
    header: 'Apertura',
    weight: 1.4,
    align: 'left',
    text: (s) => formatRowDate(s.openedAt),
  },
  {
    header: 'Cierre',
    weight: 1.4,
    align: 'left',
    text: (s) => (s.closedAt ? formatRowDate(s.closedAt) : ''),
  },
  {
    header: 'Cerró',
    weight: 1.5,
    align: 'left',
    text: (s) => s.closedByName ?? '',
  },
  {
    header: 'Base',
    weight: 1.2,
    align: 'right',
    text: (s) => formatMoney(s.openingCash),
  },
  {
    header: 'Cobrado',
    weight: 1.3,
    align: 'right',
    text: (s) => formatMoney(s.collected),
  },
  {
    header: 'Prov. y retiros',
    weight: 1.3,
    align: 'right',
    text: (s) => formatMoney(s.expensesTotal + s.cashOutTotal),
  },
  {
    header: 'Esperado',
    weight: 1.3,
    align: 'right',
    text: (s) => formatMoney(s.expectedCash),
  },
  {
    header: 'Contado',
    weight: 1.3,
    align: 'right',
    text: (s) => formatMoney(s.countedCash ?? 0),
  },
  {
    header: 'Diferencia',
    weight: 1.3,
    align: 'right',
    text: (s) => formatMoney(s.difference ?? 0),
  },
];

/**
 * Informe de cierres de caja en PDF (horizontal). Con un solo cierre trae todo
 * lo que se procesó en el turno; con varios, solo el resumen de cada cierre.
 */
export function renderCashReportPdf(report: CashReport): Promise<Buffer> {
  const single = report.sessions.length === 1;
  const title = single ? 'Cierre de caja' : 'Informe de cierres de caja';
  const doc = new PDFDocument({
    size: 'A4',
    layout: 'landscape',
    margin: MARGIN,
    bufferPages: true,
    font: regularFont as unknown as string,
    info: {
      Title: title,
      Author: 'Mi Cancha',
      Subject: `${report.businessName} · ${periodText(report)}`,
      CreationDate: report.generatedAt,
    },
  });
  doc.registerFont('Inter', regularFont);
  doc.registerFont('Inter-Bold', boldFont);

  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const width = doc.page.width - MARGIN * 2;
  const pageBottom = () => doc.page.height - MARGIN - FOOTER_SPACE;

  let y = drawHeader(doc, report, title, width);
  if (single) {
    y = renderSingle(doc, report, y, width, pageBottom);
  } else {
    y = renderMany(doc, report, y, width, pageBottom);
  }

  drawFooters(doc, title, periodText(report));
  doc.end();
  return done;
}

function renderMany(
  doc: PDFKit.PDFDocument,
  report: CashReport,
  startY: number,
  width: number,
  pageBottom: () => number,
): number {
  const sessions = report.sessions;
  const sum = (pick: (s: CashSessionDto) => number) =>
    round2(sessions.reduce((total, s) => total + pick(s), 0));
  const collected = sum((s) => s.collected);
  const difference = sum((s) => s.difference ?? 0);

  let y = drawTiles(
    doc,
    [
      {
        label: 'Cierres',
        value: String(sessions.length),
        note: 'Incluidos en el informe',
      },
      {
        label: 'Total cobrado',
        value: formatMoney(collected),
        note: 'Todos los métodos de pago',
      },
      {
        label: 'Pagos a proveedores',
        value: formatMoney(sum((s) => s.expensesTotal)),
        note: 'Sin contar anulados',
      },
      {
        label: 'Diferencia total',
        value: formatMoney(difference),
        note:
          difference < 0
            ? 'Faltante'
            : difference > 0
              ? 'Sobrante'
              : 'Cuadrado',
      },
    ],
    startY,
    width,
  );

  const columns = sessionColumns(report.registers);
  y = drawSectionTitle(doc, 'Cierres', y);
  y = drawTable(doc, columns, sessions, y, width, pageBottom);
  y = ensureRoom(doc, y + 4, ROW_HEIGHT, pageBottom);
  doc.rect(MARGIN, y, width, ROW_HEIGHT).fill('#ecfdf3');
  const totals: Record<string, string> = {
    Apertura: `Total · ${sessions.length} ${sessions.length === 1 ? 'cierre' : 'cierres'}`,
    Base: formatMoney(sum((s) => s.openingCash)),
    Cobrado: formatMoney(collected),
    'Prov. y retiros': formatMoney(
      sum((s) => s.expensesTotal + s.cashOutTotal),
    ),
    Esperado: formatMoney(sum((s) => s.expectedCash)),
    Contado: formatMoney(sum((s) => s.countedCash ?? 0)),
    Diferencia: formatMoney(difference),
  };
  drawRow(
    doc,
    columns,
    columnWidths(columns, width),
    y,
    (c) => totals[c.header] ?? '',
    'Inter-Bold',
    INK,
  );
  return y + ROW_HEIGHT;
}

function renderSingle(
  doc: PDFKit.PDFDocument,
  report: CashReport,
  startY: number,
  width: number,
  pageBottom: () => number,
): number {
  const s = report.sessions[0];
  const detail = report.detail;
  const cashIn = s.methods.find((m) => m.code === CASH_METHOD)?.amount ?? 0;
  const diff = s.difference ?? 0;

  let y = drawTiles(
    doc,
    [
      {
        label: 'Total cobrado',
        value: formatMoney(s.collected),
        note: `${s.methods.reduce((n, m) => n + m.count, 0)} pago(s)`,
      },
      {
        label: 'Efectivo esperado',
        value: formatMoney(s.expectedCash),
        note: 'Según el sistema',
      },
      {
        label: 'Efectivo contado',
        value: formatMoney(s.countedCash ?? 0),
        note: 'Contado al cerrar',
      },
      {
        label: 'Diferencia',
        value: formatMoney(diff),
        note: diff < 0 ? 'Faltante' : diff > 0 ? 'Sobrante' : 'Cuadrado',
      },
    ],
    startY,
    width,
  );

  const half = width * 0.48;
  const turn: Line[] = [
    {
      label: 'Abrió',
      value: `${s.openedByName ?? '—'} · ${formatRowDate(s.openedAt)}`,
    },
    ...(report.registers?.get(s.id)
      ? [{ label: 'Caja', value: report.registers.get(s.id)! }]
      : []),
    {
      label: 'Cerró',
      value: `${s.closedByName ?? '—'} · ${s.closedAt ? formatRowDate(s.closedAt) : '—'}`,
    },
    ...(s.openingNote
      ? [{ label: 'Nota de apertura', value: s.openingNote }]
      : []),
    ...(s.closingNote
      ? [{ label: 'Nota de cierre', value: s.closingNote }]
      : []),
  ];
  const cuadre: Line[] = [
    { label: 'Base de apertura', value: formatMoney(s.openingCash) },
    { label: '+ Cobros en efectivo', value: formatMoney(cashIn) },
    { label: '+ Ingresos de efectivo', value: formatMoney(s.cashInTotal) },
    {
      label: '− Pagos a proveedores en efectivo',
      value: formatMoney(s.cashExpensesTotal),
    },
    { label: '− Retiros de efectivo', value: formatMoney(s.cashOutTotal) },
    { label: '= Efectivo esperado', value: formatMoney(s.expectedCash) },
    { label: 'Efectivo contado', value: formatMoney(s.countedCash ?? 0) },
    { label: 'Diferencia', value: formatMoney(diff) },
  ];

  // Turno y cuadre lado a lado; la página siguiente solo si no caben.
  y = ensureRoom(doc, y, ROW_HEIGHT * (cuadre.length + 3), pageBottom);
  const leftEnd = (() => {
    drawSectionTitle(doc, 'Datos del turno', y);
    return drawTable(
      doc,
      [
        {
          header: 'Dato',
          weight: 1.2,
          align: 'left',
          text: (l: Line) => l.label,
        },
        {
          header: 'Detalle',
          weight: 3,
          align: 'left',
          text: (l: Line) => l.value,
        },
      ],
      turn,
      y + 18,
      half,
      pageBottom,
    );
  })();
  const rightEnd = drawAt(doc, MARGIN + width - half, () => {
    drawSectionTitle(doc, 'Cuadre del efectivo', y);
    return drawTable(doc, LINE_COLUMNS, cuadre, y + 18, half, pageBottom);
  });
  y = Math.max(leftEnd, rightEnd) + 14;

  if (s.methods.length > 0) {
    y = ensureRoom(doc, y, ROW_HEIGHT * 3, pageBottom);
    y = drawSectionTitle(doc, 'Cobrado por método de pago', y);
    y = drawTable(doc, METHOD_COLUMNS, s.methods, y, width * 0.5, pageBottom);
    y += 14;
  }

  if (detail) {
    y = section(
      doc,
      'Pagos recibidos',
      detail.payments,
      PAYMENT_COLUMNS,
      y,
      width,
      pageBottom,
      'No hubo pagos en este turno.',
    );

    y = section(
      doc,
      `Productos vendidos · ${detail.salesCount} ${detail.salesCount === 1 ? 'venta' : 'ventas'} por ${formatMoney(detail.salesTotal)}`,
      detail.products,
      PRODUCT_COLUMNS,
      y,
      width * 0.62,
      pageBottom,
      'No se vendieron productos en este turno.',
    );
    if (detail.voidedSalesCount > 0) {
      y = ensureRoom(doc, y, 18, pageBottom);
      doc
        .font('Inter')
        .fontSize(8.5)
        .fillColor(MUTED)
        .text(
          `Ventas anuladas en el turno: ${detail.voidedSalesCount} por ${formatMoney(detail.voidedSalesTotal)} (no suman al total).`,
          MARGIN,
          y - 8,
          { width },
        );
      y += 12;
    }
  }

  if (s.expenses.length > 0) {
    y = section(
      doc,
      'Pagos a proveedores',
      s.expenses,
      EXPENSE_COLUMNS,
      y,
      width,
      pageBottom,
    );
  }
  if (s.movements.length > 0) {
    y = section(
      doc,
      'Ingresos y retiros de efectivo',
      s.movements,
      MOVEMENT_COLUMNS,
      y,
      width,
      pageBottom,
    );
  }
  if (s.cuts.length > 0) {
    y = section(
      doc,
      'Cortes parciales',
      s.cuts,
      CUT_COLUMNS,
      y,
      width,
      pageBottom,
    );
  }
  return y;
}

function section<T>(
  doc: PDFKit.PDFDocument,
  title: string,
  rows: T[],
  columns: Column<T>[],
  startY: number,
  tableWidth: number,
  pageBottom: () => number,
  emptyText?: string,
): number {
  let y = ensureRoom(doc, startY, ROW_HEIGHT * 3, pageBottom);
  y = drawSectionTitle(doc, title, y);
  if (rows.length === 0) {
    doc
      .font('Inter')
      .fontSize(9)
      .fillColor(MUTED)
      .text(emptyText ?? 'Sin registros.', MARGIN, y, { width: tableWidth });
    return y + 26;
  }
  y = drawTable(doc, columns, rows, y, tableWidth, pageBottom);
  return y + 14;
}

/** Corre un dibujo de tabla desplazado a [x]: las tablas siempre arrancan en el margen. */
function drawAt(
  doc: PDFKit.PDFDocument,
  x: number,
  draw: () => number,
): number {
  doc.save();
  doc.translate(x - MARGIN, 0);
  const end = draw();
  doc.restore();
  return end;
}

function periodText(report: CashReport): string {
  const first = report.sessions[0];
  const last = report.sessions[report.sessions.length - 1];
  const opened = formatRowDate(first.openedAt);
  const closed = last.closedAt ? formatRowDate(last.closedAt) : '';
  return `${opened} a ${closed}`;
}

interface Tile {
  label: string;
  value: string;
  note: string;
}

function drawTiles(
  doc: PDFKit.PDFDocument,
  tiles: Tile[],
  y: number,
  width: number,
): number {
  const gap = 10;
  const tileWidth = (width - gap * (tiles.length - 1)) / tiles.length;
  const height = 52;
  tiles.forEach((tile, i) => {
    const x = MARGIN + i * (tileWidth + gap);
    doc.roundedRect(x, y, tileWidth, height, 6).fill(TILE_BG);
    doc
      .font('Inter')
      .fontSize(8.5)
      .fillColor(MUTED)
      .text(tile.label, x + 10, y + 8, { width: tileWidth - 20 });
    doc
      .font('Inter-Bold')
      .fontSize(13)
      .fillColor(INK)
      .text(tile.value, x + 10, y + 21, {
        width: tileWidth - 20,
        lineBreak: false,
        ellipsis: true,
      });
    doc
      .font('Inter')
      .fontSize(7.5)
      .fillColor(MUTED)
      .text(tile.note, x + 10, y + 39, {
        width: tileWidth - 20,
        lineBreak: false,
        ellipsis: true,
      });
  });
  return y + height + 16;
}

function drawHeader(
  doc: PDFKit.PDFDocument,
  report: CashReport,
  title: string,
  width: number,
): number {
  const logoHeight = 38;
  doc.image(logo, MARGIN, MARGIN, { height: logoHeight });

  const textLeft = MARGIN + logoHeight * LOGO_RATIO + 16;
  const textWidth = MARGIN + width - textLeft;
  doc
    .font('Inter-Bold')
    .fontSize(15)
    .fillColor(INK)
    .text(title, textLeft, MARGIN, { width: textWidth, align: 'right' });
  doc
    .font('Inter-Bold')
    .fontSize(11)
    .fillColor(BRAND_GREEN)
    .text(report.businessName, textLeft, MARGIN + 20, {
      width: textWidth,
      align: 'right',
      height: 14,
      ellipsis: true,
    });
  doc
    .font('Inter')
    .fontSize(9)
    .fillColor(MUTED)
    .text(
      `Generado el ${formatGeneratedAt(report.generatedAt)}`,
      textLeft,
      MARGIN + 36,
      { width: textWidth, align: 'right' },
    );

  const ruleY = MARGIN + logoHeight + 12;
  doc
    .moveTo(MARGIN, ruleY)
    .lineTo(MARGIN + width, ruleY)
    .lineWidth(1.5)
    .strokeColor(BRAND_GREEN)
    .stroke();
  doc
    .font('Inter-Bold')
    .fontSize(11)
    .fillColor(INK)
    .text(
      report.sessions.length === 1
        ? `Turno: ${periodText(report)}`
        : `Cierres del ${periodText(report)}`,
      MARGIN,
      ruleY + 10,
      { width },
    );
  return ruleY + 32;
}

/** «Página x de y» en todas las páginas, una vez que se sabe cuántas son. */
function drawFooters(
  doc: PDFKit.PDFDocument,
  title: string,
  period: string,
): void {
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    doc.page.margins.bottom = 0;
    const width = doc.page.width - MARGIN * 2;
    const y = doc.page.height - MARGIN - 8;
    doc
      .font('Inter')
      .fontSize(8)
      .fillColor(MUTED)
      .text(`Mi Cancha · ${title} · ${period}`, MARGIN, y, {
        width: width * 0.7,
        align: 'left',
        lineBreak: false,
      })
      .text(
        `Página ${i - range.start + 1} de ${range.count}`,
        MARGIN + width * 0.7,
        y,
        {
          width: width * 0.3,
          align: 'right',
          lineBreak: false,
        },
      );
  }
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
