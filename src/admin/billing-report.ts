import PDFDocument from 'pdfkit';
import {
  formatGeneratedAt,
  formatMoney,
  formatRowDate,
  periodLabel,
} from '../payments/report/payments-report.model.js';
import {
  BRAND_GREEN,
  boldFont,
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
  type Column,
} from '../payments/report/payments-report.pdf.js';
import { PAYMENT_METHOD_NAMES } from './dto/billing.dto.js';
import type { SubscriptionPaymentDto } from './dto/billing.dto.js';

/** Datos del informe de cobros de suscripciones, listos para pintar. */
export interface BillingReport {
  /** Días (AAAA-MM-DD) del filtro; null si no se acotó. */
  from: string | null;
  to: string | null;
  filters: { method: string | null; search: string | null };
  generatedAt: Date;
  rows: SubscriptionPaymentDto[];
  totals: {
    count: number;
    /** Lo pagado. */
    amount: number;
    /** Lo que correspondía pagar, solo de los pagos con desglose. */
    totalDue: number;
    discount: number;
  };
  byMethod: { method: string; count: number; amount: number }[];
}

/** Lo que cubre cada concepto por todos los meses del pago; null si el pago no tiene desglose. */
const detail = (p: SubscriptionPaymentDto, monthly: number): number | null =>
  p.totalDue > 0 ? monthly * p.months : null;

const money = (value: number | null) =>
  value === null ? '—' : formatMoney(value);

const COLUMNS: Column<SubscriptionPaymentDto>[] = [
  {
    header: 'Fecha',
    weight: 1.0,
    align: 'left',
    text: (p) => formatRowDate(p.paidAt).split(',')[0],
  },
  {
    header: 'Cliente',
    weight: 3.2,
    align: 'left',
    text: (p) => p.businessName,
  },
  {
    header: 'Plan',
    weight: 1.7,
    align: 'left',
    text: (p) =>
      p.planName
        .replace(/ · según canchas$/, '')
        .replace(/ · según canchas$/, ''),
  },
  {
    header: 'Canchas',
    weight: 1.0,
    align: 'right',
    text: (p) => (p.courts ? String(p.courts) : '—'),
  },
  {
    header: 'Meses',
    weight: 0.8,
    align: 'right',
    text: (p) => String(p.months),
  },
  {
    header: 'Método',
    weight: 1.25,
    align: 'left',
    text: (p) => PAYMENT_METHOD_NAMES[p.method],
  },
  {
    header: 'Referencia',
    weight: 1.55,
    align: 'left',
    text: (p) => p.reference || p.account || '—',
  },
  {
    header: 'Plan $',
    weight: 1.15,
    align: 'right',
    text: (p) => money(detail(p, p.planMonthly)),
  },
  {
    header: 'Ventas',
    weight: 0.95,
    align: 'right',
    text: (p) => money(detail(p, p.salesModuleMonthly)),
  },
  {
    header: 'Descuento',
    weight: 1.15,
    align: 'right',
    text: (p) => {
      const value = detail(p, p.discountMonthly);
      if (value === null) return '—';
      return value === 0 ? '$ 0' : `- ${formatMoney(value)}`;
    },
  },
  {
    header: 'A pagar',
    weight: 1.15,
    align: 'right',
    text: (p) => money(p.totalDue > 0 ? p.totalDue : null),
  },
  {
    header: 'Pagado',
    weight: 1.15,
    align: 'right',
    text: (p) => formatMoney(p.amount),
  },
];

const METHOD_COLUMNS: Column<BillingReport['byMethod'][number]>[] = [
  { header: 'Método de pago', weight: 3, align: 'left', text: (m) => m.method },
  { header: 'Pagos', weight: 1, align: 'right', text: (m) => String(m.count) },
  {
    header: 'Total',
    weight: 1.8,
    align: 'right',
    text: (m) => formatMoney(m.amount),
  },
];

function periodText(report: BillingReport): string {
  if (!report.from && !report.to) return 'Todos los pagos registrados';
  if (report.from && report.to) {
    return periodLabel({ from: report.from, to: report.to });
  }
  return report.from
    ? `Desde ${periodLabel({ from: report.from, to: report.from })}`
    : `Hasta ${periodLabel({ from: report.to!, to: report.to! })}`;
}

/** Informe de cobros de suscripciones en PDF (horizontal): resumen por método y detalle de cada pago. */
export function renderBillingPdf(report: BillingReport): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    layout: 'landscape',
    margin: MARGIN,
    bufferPages: true,
    font: regularFont as unknown as string,
    info: {
      Title: 'Informe de cobros',
      Author: 'Mi Cancha',
      Subject: periodText(report),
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
      width * 0.45,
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
      .text('No hay pagos registrados con estos filtros.', MARGIN, y + 10, {
        width,
        align: 'center',
      });
  } else {
    y = drawTable(doc, COLUMNS, report.rows, y, width, pageBottom);
    y = ensureRoom(doc, y + 4, ROW_HEIGHT, pageBottom);
    doc.rect(MARGIN, y, width, ROW_HEIGHT).fill('#ecfdf3');
    const totals: Record<number, string> = {
      0: 'Total',
      1: `${report.totals.count} ${report.totals.count === 1 ? 'pago' : 'pagos'}`,
      10: report.totals.totalDue > 0 ? formatMoney(report.totals.totalDue) : '',
      11: formatMoney(report.totals.amount),
    };
    drawRow(
      doc,
      COLUMNS,
      columnWidths(COLUMNS, width),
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

function drawHeader(
  doc: PDFKit.PDFDocument,
  report: BillingReport,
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
    .text('Informe de cobros', textLeft, MARGIN, {
      width: textWidth,
      align: 'right',
    });
  doc
    .font('Inter-Bold')
    .fontSize(11)
    .fillColor(BRAND_GREEN)
    .text('Pagos de suscripciones', textLeft, MARGIN + 20, {
      width: textWidth,
      align: 'right',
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

  const filters = [
    report.filters.method && `Método: ${report.filters.method}`,
    report.filters.search && `Búsqueda: ${report.filters.search}`,
  ].filter(Boolean);
  doc
    .font('Inter-Bold')
    .fontSize(11)
    .fillColor(INK)
    .text(`Periodo: ${periodText(report)}`, MARGIN, ruleY + 10, { width });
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
  report: BillingReport,
  y: number,
  width: number,
): number {
  const { totals } = report;
  const difference =
    totals.totalDue > 0 ? totals.amount - totals.totalDue : null;
  const tiles = [
    {
      label: 'Total cobrado',
      value: formatMoney(totals.amount),
      note: `${totals.count} pago(s)`,
    },
    {
      label: 'Descuentos otorgados',
      value: formatMoney(totals.discount),
      note: 'En los pagos con desglose',
    },
    {
      label: 'Diferencia contra lo que tocaba',
      value: difference === null ? '—' : formatMoney(difference),
      note:
        difference === null
          ? 'Sin pagos con desglose'
          : difference < 0
            ? 'Se pagó menos de lo que tocaba'
            : 'Pagado − A pagar',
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

function drawFooters(doc: PDFKit.PDFDocument, report: BillingReport): void {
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
      .text(
        `Mi Cancha · Informe de cobros · ${periodText(report)}`,
        MARGIN,
        y,
        { width: width * 0.7, align: 'left', lineBreak: false },
      )
      .text(
        `Página ${i - range.start + 1} de ${range.count}`,
        MARGIN + width * 0.7,
        y,
        { width: width * 0.3, align: 'right', lineBreak: false },
      );
  }
}
