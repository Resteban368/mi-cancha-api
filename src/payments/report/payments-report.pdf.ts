import PDFDocument from 'pdfkit';
import {
  INTER_BOLD_WOFF_BASE64,
  INTER_REGULAR_WOFF_BASE64,
  LOGO_PNG_BASE64,
} from '../../reports/report-assets.js';
import {
  formatGeneratedAt,
  formatMoney,
  formatRowDate,
  KIND_LABELS,
  periodLabel,
  type PaymentsReport,
  type PaymentsReportRow,
} from './payments-report.model.js';

export const MARGIN = 36;
export const ROW_HEIGHT = 20;
const CELL_PADDING = 5;
const FONT_SIZE = 8.5;
export const FOOTER_SPACE = 26;

export const BRAND_GREEN = '#16a34a';
export const INK = '#0f1b2d';
export const MUTED = '#64748b';
const LINE = '#e2e8f0';
const STRIPE = '#f8fafc';
export const HEAD_BG = '#0f1b2d';
export const TILE_BG = '#f1f5f9';

export const regularFont = Buffer.from(INTER_REGULAR_WOFF_BASE64, 'base64');
export const boldFont = Buffer.from(INTER_BOLD_WOFF_BASE64, 'base64');
export const logo = Buffer.from(LOGO_PNG_BASE64, 'base64');
export const LOGO_RATIO = 659 / 120;

export interface Column<T> {
  header: string;
  weight: number;
  align: 'left' | 'right' | 'center';
  text: (row: T) => string;
}

const DETAIL_COLUMNS: Column<PaymentsReportRow>[] = [
  {
    header: 'Fecha',
    weight: 1.35,
    align: 'left',
    text: (r) => formatRowDate(r.receivedAt),
  },
  { header: 'Cliente', weight: 1.65, align: 'left', text: (r) => r.customer },
  {
    header: 'Tipo',
    weight: 1.15,
    align: 'left',
    text: (r) => KIND_LABELS[r.kind],
  },
  { header: 'Detalle', weight: 1.95, align: 'left', text: (r) => r.detail },
  { header: 'Concepto', weight: 1.2, align: 'left', text: (r) => r.concept },
  { header: 'Método', weight: 1.5, align: 'left', text: (r) => r.method },
  {
    header: 'Referencia',
    weight: 1.2,
    align: 'left',
    text: (r) => r.reference || '—',
  },
  {
    header: 'Registró',
    weight: 1.3,
    align: 'left',
    text: (r) => r.registeredBy,
  },
  {
    header: 'Cancha',
    weight: 1.1,
    align: 'right',
    text: (r) => formatMoney(r.courtAmount),
  },
  {
    header: 'Consumo',
    weight: 1.1,
    align: 'right',
    text: (r) => formatMoney(r.productsAmount),
  },
  {
    header: 'Total',
    weight: 1.2,
    align: 'right',
    text: (r) => formatMoney(r.amount),
  },
];

const METHOD_COLUMNS: Column<PaymentsReport['byMethod'][number]>[] = [
  { header: 'Método de pago', weight: 3, align: 'left', text: (m) => m.method },
  { header: 'Pagos', weight: 1, align: 'right', text: (m) => String(m.count) },
  {
    header: 'Cancha',
    weight: 1.6,
    align: 'right',
    text: (m) => formatMoney(m.courtAmount),
  },
  {
    header: 'Consumo',
    weight: 1.6,
    align: 'right',
    text: (m) => formatMoney(m.productsAmount),
  },
  {
    header: 'Total',
    weight: 1.6,
    align: 'right',
    text: (m) => formatMoney(m.amount),
  },
];

/**
 * Informe de pagos en PDF (horizontal): logo, negocio y periodo arriba, un
 * resumen con totales y por método, y el detalle de cada pago.
 */
export function renderPaymentsPdf(report: PaymentsReport): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    layout: 'landscape',
    margin: MARGIN,
    bufferPages: true,
    // pdfkit acepta los bytes de la fuente (los tipos solo declaran una ruta). Así no
    // carga Helvetica de node_modules, que Vercel no empaqueta.
    font: regularFont as unknown as string,
    info: {
      Title: 'Informe de pagos',
      Author: 'Mi Cancha',
      Subject: `${report.businessName} · ${periodLabel(report)}`,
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

  let y = drawHeader(doc, report, width);
  y = drawTiles(doc, report, y, width);

  if (report.byMethod.length > 0) {
    y = drawSectionTitle(doc, 'Totales por método de pago', y);
    y = drawTable(
      doc,
      METHOD_COLUMNS,
      report.byMethod,
      y,
      width * 0.62,
      pageBottom,
    );
    y += 14;
  }

  y = ensureRoom(doc, y, ROW_HEIGHT * 3, pageBottom);
  y = drawSectionTitle(doc, 'Detalle de pagos', y);
  if (report.rows.length === 0) {
    doc
      .font('Inter')
      .fontSize(10)
      .fillColor(MUTED)
      .text('No hay pagos aprobados en este periodo.', MARGIN, y + 10, {
        width,
        align: 'center',
      });
  } else {
    y = drawTable(doc, DETAIL_COLUMNS, report.rows, y, width, pageBottom);
    y = ensureRoom(doc, y + 4, ROW_HEIGHT, pageBottom);
    doc.rect(MARGIN, y, width, ROW_HEIGHT).fill('#ecfdf3');
    const widths = columnWidths(DETAIL_COLUMNS, width);
    const totals: Record<number, string> = {
      0: `Total · ${report.totals.count} ${report.totals.count === 1 ? 'pago' : 'pagos'}`,
      8: formatMoney(report.totals.courtAmount),
      9: formatMoney(report.totals.productsAmount),
      10: formatMoney(report.totals.amount),
    };
    drawRow(
      doc,
      DETAIL_COLUMNS,
      widths,
      y,
      (_c, i) => totals[i] ?? '',
      'Inter-Bold',
      INK,
    );
  }

  drawFooters(doc, report);
  doc.end();
  return done;
}

export function columnWidths<T>(columns: Column<T>[], total: number): number[] {
  const weights = columns.reduce((sum, c) => sum + c.weight, 0);
  return columns.map((c) => (c.weight / weights) * total);
}

export function ensureRoom(
  doc: PDFKit.PDFDocument,
  y: number,
  needed: number,
  pageBottom: () => number,
): number {
  if (y + needed <= pageBottom()) return y;
  doc.addPage();
  return MARGIN;
}

function drawHeader(
  doc: PDFKit.PDFDocument,
  report: PaymentsReport,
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
    .text('Informe de pagos', textLeft, MARGIN, {
      width: textWidth,
      align: 'right',
    });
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
      {
        width: textWidth,
        align: 'right',
      },
    );

  const ruleY = MARGIN + logoHeight + 12;
  doc
    .moveTo(MARGIN, ruleY)
    .lineTo(MARGIN + width, ruleY)
    .lineWidth(1.5)
    .strokeColor(BRAND_GREEN)
    .stroke();

  // Periodo y filtros usados.
  const filters = [
    report.filters.method && `Método: ${report.filters.method}`,
    report.filters.customer && `Cliente: ${report.filters.customer}`,
  ].filter(Boolean);
  doc
    .font('Inter-Bold')
    .fontSize(11)
    .fillColor(INK)
    .text(`Periodo: ${periodLabel(report)}`, MARGIN, ruleY + 10, { width });
  if (filters.length > 0) {
    doc
      .font('Inter')
      .fontSize(9)
      .fillColor(MUTED)
      .text(filters.join(' · '), MARGIN, ruleY + 25, { width });
  }
  return ruleY + (filters.length > 0 ? 44 : 32);
}

function drawTiles(
  doc: PDFKit.PDFDocument,
  report: PaymentsReport,
  y: number,
  width: number,
): number {
  const tiles = [
    {
      label: 'Total recibido',
      value: formatMoney(report.totals.amount),
      note: `${report.totals.count} pago(s)`,
    },
    {
      label: 'Reservas de cancha',
      value: formatMoney(report.totals.courtAmount),
      note: 'Lo que fue para la cancha',
    },
    {
      label: 'Consumos y ventas',
      value: formatMoney(report.totals.productsAmount),
      note: 'Productos y ventas sueltas',
    },
    {
      label: 'Devoluciones',
      value: formatMoney(report.totals.refundedAmount),
      note: `${report.totals.refundedCount} pago(s) · no suman al total`,
    },
  ];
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

export function drawSectionTitle(
  doc: PDFKit.PDFDocument,
  title: string,
  y: number,
): number {
  doc.font('Inter-Bold').fontSize(10.5).fillColor(INK).text(title, MARGIN, y);
  return y + 18;
}

export function drawTable<T>(
  doc: PDFKit.PDFDocument,
  columns: Column<T>[],
  rows: T[],
  startY: number,
  tableWidth: number,
  pageBottom: () => number,
): number {
  const widths = columnWidths(columns, tableWidth);
  let y = drawHead(doc, columns, widths, startY);
  rows.forEach((row, index) => {
    if (y + ROW_HEIGHT > pageBottom()) {
      doc.addPage();
      y = drawHead(doc, columns, widths, MARGIN);
    }
    if (index % 2 === 1)
      doc.rect(MARGIN, y, tableWidth, ROW_HEIGHT).fill(STRIPE);
    drawRow(doc, columns, widths, y, (c) => c.text(row), 'Inter', INK);
    doc
      .moveTo(MARGIN, y + ROW_HEIGHT)
      .lineTo(MARGIN + tableWidth, y + ROW_HEIGHT)
      .lineWidth(0.5)
      .strokeColor(LINE)
      .stroke();
    y += ROW_HEIGHT;
  });
  return y;
}

function drawHead<T>(
  doc: PDFKit.PDFDocument,
  columns: Column<T>[],
  widths: number[],
  y: number,
): number {
  const tableWidth = widths.reduce((a, b) => a + b, 0);
  doc.rect(MARGIN, y, tableWidth, ROW_HEIGHT + 2).fill(HEAD_BG);
  drawRow(
    doc,
    columns,
    widths,
    y + 1,
    (c) => c.header,
    'Inter-Bold',
    '#ffffff',
  );
  return y + ROW_HEIGHT + 2;
}

export function drawRow<T>(
  doc: PDFKit.PDFDocument,
  columns: Column<T>[],
  widths: number[],
  y: number,
  text: (column: Column<T>, index: number) => string,
  font: 'Inter' | 'Inter-Bold',
  color: string,
): void {
  doc.font(font).fontSize(FONT_SIZE).fillColor(color);
  let x = MARGIN;
  columns.forEach((column, i) => {
    const value = text(column, i);
    if (value) {
      doc.text(value, x + CELL_PADDING, y + 6, {
        width: widths[i] - CELL_PADDING * 2,
        height: FONT_SIZE + 2,
        ellipsis: true,
        lineBreak: false,
        align: column.align,
      });
    }
    x += widths[i];
  });
}

/** «Página x de y» en todas las páginas, una vez que se sabe cuántas son. */
function drawFooters(doc: PDFKit.PDFDocument, report: PaymentsReport): void {
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    // El pie queda dentro del margen inferior: sin esto pdfkit abriría otra página.
    doc.page.margins.bottom = 0;
    const width = doc.page.width - MARGIN * 2;
    const y = doc.page.height - MARGIN - 8;
    doc
      .font('Inter')
      .fontSize(8)
      .fillColor(MUTED)
      .text(
        `Mi Cancha · Informe de pagos · ${periodLabel(report)}`,
        MARGIN,
        y,
        {
          width: width * 0.7,
          align: 'left',
          lineBreak: false,
        },
      )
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
