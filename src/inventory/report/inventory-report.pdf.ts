import PDFDocument from 'pdfkit';
import {
  INTER_BOLD_WOFF_BASE64,
  INTER_REGULAR_WOFF_BASE64,
  LOGO_PNG_BASE64,
} from '../../reports/report-assets.js';
import {
  cellText,
  formatGeneratedAt,
  formatMoney,
  reportColumns,
  reportTitle,
  type InventoryReport,
  type ReportColumn,
} from './inventory-report.model.js';

const MARGIN = 36;
const ROW_HEIGHT = 20;
const CELL_PADDING = 6;
const FONT_SIZE = 9;
/** Espacio al pie de cada página para "Página x de y". */
const FOOTER_SPACE = 26;

const BRAND_GREEN = '#16a34a';
const INK = '#0f1b2d';
const MUTED = '#64748b';
const LINE = '#e2e8f0';
const STRIPE = '#f8fafc';
const HEAD_BG = '#0f1b2d';

const regularFont = Buffer.from(INTER_REGULAR_WOFF_BASE64, 'base64');
const boldFont = Buffer.from(INTER_BOLD_WOFF_BASE64, 'base64');
const logo = Buffer.from(LOGO_PNG_BASE64, 'base64');
/** Proporción del logo horizontal (659 × 120). */
const LOGO_RATIO = 659 / 120;

/**
 * Informe en PDF: logo de Mi Cancha, nombre del negocio y fecha de generación
 * arriba, tabla de productos y totales. Con precio de venta (8 columnas) la
 * hoja va horizontal para que quepa.
 */
export function renderInventoryPdf(report: InventoryReport): Promise<Buffer> {
  const columns = reportColumns(report);
  const doc = new PDFDocument({
    size: 'A4',
    layout: columns.length > 6 ? 'landscape' : 'portrait',
    margin: MARGIN,
    bufferPages: true,
    // pdfkit acepta los bytes de la fuente (los tipos solo declaran una ruta). Así no
    // carga Helvetica de node_modules, que Vercel no empaqueta.
    font: regularFont as unknown as string,
    info: {
      Title: reportTitle(report.type),
      Author: 'Mi Cancha',
      Subject: report.businessName,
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

  const tableWidth = doc.page.width - MARGIN * 2;
  const widths = columnWidths(columns, tableWidth);
  const pageBottom = () => doc.page.height - MARGIN - FOOTER_SPACE;

  let y = drawHeader(doc, report, tableWidth);
  y = drawTableHead(doc, columns, widths, y);

  if (report.rows.length === 0) {
    doc
      .font('Inter')
      .fontSize(10)
      .fillColor(MUTED)
      .text('No hay productos con control de inventario.', MARGIN, y + 14, {
        width: tableWidth,
        align: 'center',
      });
  }

  report.rows.forEach((row, index) => {
    if (y + ROW_HEIGHT > pageBottom()) {
      doc.addPage();
      y = drawTableHead(doc, columns, widths, MARGIN);
    }
    if (index % 2 === 1) {
      doc.rect(MARGIN, y, tableWidth, ROW_HEIGHT).fill(STRIPE);
    }
    drawCells(
      doc,
      columns,
      widths,
      y,
      (column) => cellText(row, column),
      'Inter',
      INK,
    );
    doc
      .moveTo(MARGIN, y + ROW_HEIGHT)
      .lineTo(MARGIN + tableWidth, y + ROW_HEIGHT)
      .lineWidth(0.5)
      .strokeColor(LINE)
      .stroke();
    y += ROW_HEIGHT;
  });

  if (report.rows.length > 0) {
    if (y + ROW_HEIGHT + 4 > pageBottom()) {
      doc.addPage();
      y = MARGIN;
    }
    y += 4;
    doc.rect(MARGIN, y, tableWidth, ROW_HEIGHT).fill('#ecfdf3');
    drawCells(
      doc,
      columns,
      widths,
      y,
      (column) => totalCell(report, column),
      'Inter-Bold',
      INK,
    );
  }

  drawFooters(doc, report);
  doc.end();
  return done;
}

function columnWidths(columns: ReportColumn[], total: number): number[] {
  const weights = columns.reduce((sum, c) => sum + c.weight, 0);
  return columns.map((c) => (c.weight / weights) * total);
}

function drawHeader(
  doc: PDFKit.PDFDocument,
  report: InventoryReport,
  tableWidth: number,
): number {
  const logoHeight = 38;
  doc.image(logo, MARGIN, MARGIN, { height: logoHeight });

  const textLeft = MARGIN + logoHeight * LOGO_RATIO + 16;
  const textWidth = MARGIN + tableWidth - textLeft;
  doc
    .font('Inter-Bold')
    .fontSize(15)
    .fillColor(INK)
    .text(reportTitle(report.type), textLeft, MARGIN, {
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
      { width: textWidth, align: 'right' },
    );

  const ruleY = MARGIN + logoHeight + 12;
  doc
    .moveTo(MARGIN, ruleY)
    .lineTo(MARGIN + tableWidth, ruleY)
    .lineWidth(1.5)
    .strokeColor(BRAND_GREEN)
    .stroke();
  return ruleY + 14;
}

function drawTableHead(
  doc: PDFKit.PDFDocument,
  columns: ReportColumn[],
  widths: number[],
  y: number,
): number {
  const tableWidth = widths.reduce((a, b) => a + b, 0);
  doc.rect(MARGIN, y, tableWidth, ROW_HEIGHT + 2).fill(HEAD_BG);
  drawCells(
    doc,
    columns,
    widths,
    y + 1,
    (column) => column.header,
    'Inter-Bold',
    '#ffffff',
  );
  return y + ROW_HEIGHT + 2;
}

function drawCells(
  doc: PDFKit.PDFDocument,
  columns: ReportColumn[],
  widths: number[],
  y: number,
  text: (column: ReportColumn) => string,
  font: 'Inter' | 'Inter-Bold',
  color: string,
): void {
  doc.font(font).fontSize(FONT_SIZE).fillColor(color);
  let x = MARGIN;
  columns.forEach((column, i) => {
    const value = text(column);
    if (value) {
      doc.text(value, x + CELL_PADDING, y + 6, {
        width: widths[i] - CELL_PADDING * 2,
        height: FONT_SIZE + 2,
        ellipsis: true,
        align: column.align,
      });
    }
    x += widths[i];
  });
}

function totalCell(report: InventoryReport, column: ReportColumn): string {
  switch (column.key) {
    case 'name':
      return `Total · ${report.rows.length} ${
        report.rows.length === 1 ? 'producto' : 'productos'
      }`;
    case 'costTotal':
      return formatMoney(report.totals.costTotal);
    case 'saleTotal':
      return formatMoney(report.totals.saleTotal);
    default:
      return '';
  }
}

/** "Página x de y" en todas las páginas, una vez que se sabe cuántas son. */
function drawFooters(doc: PDFKit.PDFDocument, report: InventoryReport): void {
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
      .text(`Mi Cancha · ${reportTitle(report.type)}`, MARGIN, y, {
        width: width / 2,
        align: 'left',
        lineBreak: false,
      })
      .text(
        `Página ${i - range.start + 1} de ${range.count}`,
        MARGIN + width / 2,
        y,
        {
          width: width / 2,
          align: 'right',
          lineBreak: false,
        },
      );
  }
}
