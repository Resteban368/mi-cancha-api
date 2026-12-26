import PDFDocument from 'pdfkit';
import {
  formatGeneratedAt,
  formatMoney,
  formatRowDate,
} from '../payments/report/payments-report.model.js';
import {
  BRAND_GREEN,
  boldFont,
  drawTable,
  INK,
  logo,
  LOGO_RATIO,
  MARGIN,
  MUTED,
  regularFont,
  type Column,
} from '../payments/report/payments-report.pdf.js';
import { PAYMENT_METHOD_NAMES } from './dto/billing.dto.js';
import type { SubscriptionPaymentDto } from './dto/billing.dto.js';

export interface InvoiceData {
  payment: SubscriptionPaymentDto;
  client: {
    ownerName: string;
    phone: string | null;
    email: string | null;
    address: string;
    city: string | null;
  };
}

/** «MC-000012». */
export const invoiceCode = (number: number) =>
  `MC-${String(number).padStart(6, '0')}`;

interface Line {
  concept: string;
  quantity: string;
  unit: string;
  total: string;
}

/** Los renglones del cobro; un pago anterior al desglose es un solo renglón por lo pagado. */
export function invoiceLines(p: SubscriptionPaymentDto): Line[] {
  const months = p.months === 1 ? '1 mes' : `${p.months} meses`;
  const courts = p.courts
    ? ` · ${p.courts} ${p.courts === 1 ? 'cancha' : 'canchas'}`
    : '';
  const plan = `Plan ${p.planName.replace(/ · según canchas$/, '')}${courts}`;
  if (p.planMonthly + p.salesModuleMonthly === 0) {
    return [
      {
        concept: plan,
        quantity: months,
        unit: '—',
        total: formatMoney(p.amount),
      },
    ];
  }
  const line = (concept: string, monthly: number): Line => ({
    concept,
    quantity: months,
    unit: formatMoney(monthly),
    total: formatMoney(monthly * p.months),
  });
  const lines = [line(plan, p.planMonthly)];
  if (p.salesModuleMonthly > 0) {
    lines.push(line('Módulo Ventas e inventario', p.salesModuleMonthly));
  }
  return lines;
}

const COLUMNS: Column<Line>[] = [
  { header: 'Concepto', weight: 4, align: 'left', text: (l) => l.concept },
  { header: 'Cantidad', weight: 1.2, align: 'right', text: (l) => l.quantity },
  { header: 'Valor mensual', weight: 1.5, align: 'right', text: (l) => l.unit },
  { header: 'Total', weight: 1.5, align: 'right', text: (l) => l.total },
];

/** «Descuento fijo · Motivo» o «Descuento 10 % · Motivo», sin repetir la palabra. */
export function discountTitle(label: string | null): string {
  if (!label) return 'Descuento';
  return label.startsWith('Descuento') ? label : `Descuento ${label}`;
}

const day = (date: Date) => formatRowDate(date).split(',')[0];

/** Comprobante de un pago de suscripción, en una hoja vertical para enviar al cliente. */
export function renderInvoicePdf({
  payment: p,
  client,
}: InvoiceData): Promise<Buffer> {
  const code = invoiceCode(p.number);
  const doc = new PDFDocument({
    size: 'A4',
    margin: MARGIN,
    font: regularFont as unknown as string,
    info: {
      Title: `Comprobante de pago ${code}`,
      Author: 'Mi Cancha',
      Subject: p.businessName,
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
  const text = (
    value: string,
    y: number,
    {
      size = 10,
      bold = false,
      color = INK,
      align = 'left' as 'left' | 'right',
      x = MARGIN,
      w = width,
    } = {},
  ) => {
    doc
      .font(bold ? 'Inter-Bold' : 'Inter')
      .fontSize(size)
      .fillColor(color)
      .text(value, x, y, { width: w, align });
    return doc.y + 3;
  };

  doc.image(logo, MARGIN, MARGIN, { height: 34 });
  const headLeft = MARGIN + 34 * LOGO_RATIO + 16;
  const head = {
    x: headLeft,
    w: MARGIN + width - headLeft,
    align: 'right' as const,
  };
  let y = text('Comprobante de pago', MARGIN, {
    ...head,
    size: 15,
    bold: true,
  });
  y = text(code, y, { ...head, size: 12, bold: true, color: BRAND_GREEN });
  y = text(`Fecha del pago: ${day(p.paidAt)}`, y, {
    ...head,
    size: 9,
    color: MUTED,
  });

  y += 18;
  y = text('Cliente', y, { size: 9, color: MUTED });
  y = text(p.businessName, y, { size: 12, bold: true });
  const contact = [
    client.ownerName,
    [client.address, client.city].filter(Boolean).join(', '),
    [client.phone, client.email].filter(Boolean).join(' · '),
  ].filter(Boolean);
  for (const value of contact) y = text(value, y);

  y += 8;
  y = text(`Periodo cubierto: ${day(p.periodStart)} a ${day(p.periodEnd)}`, y);
  y += 8;
  y = drawTable(
    doc,
    COLUMNS,
    invoiceLines(p),
    y,
    width,
    () => doc.page.height - MARGIN,
  );

  y += 10;
  const row = (label: string, value: string, bold = false) => {
    const size = bold ? 12 : 10;
    // La fila mide lo que mida la parte más alta: la etiqueta puede ocupar varias líneas.
    const labelEnd = text(label, y, {
      x: MARGIN + width - 320,
      w: 230,
      size,
      bold,
    });
    const valueEnd = text(value, y, {
      x: MARGIN + width - 80,
      w: 80,
      size,
      bold,
      align: 'right',
    });
    y = Math.max(labelEnd, valueEnd);
  };
  if (p.discountTotal > 0) {
    row('Subtotal', formatMoney(p.totalDue + p.discountTotal));
    row(discountTitle(p.discountLabel), `- ${formatMoney(p.discountTotal)}`);
  }
  const hasDetail = p.planMonthly + p.salesModuleMonthly > 0;
  if (hasDetail) row('Total', formatMoney(p.totalDue), true);
  row('Valor pagado', formatMoney(p.amount), true);
  if (hasDetail && p.amount < p.totalDue) {
    row('Saldo pendiente', formatMoney(p.totalDue - p.amount));
  }
  if (hasDetail && p.amount > p.totalDue) {
    row('Pagado de más', formatMoney(p.amount - p.totalDue));
  }

  y += 16;
  y = text(`Método de pago: ${PAYMENT_METHOD_NAMES[p.method]}`, y);
  if (p.account) y = text(`Cuenta que recibió: ${p.account}`, y);
  if (p.reference) y = text(`Referencia: ${p.reference}`, y);
  if (p.note) y = text(`Nota: ${p.note}`, y);

  text(
    `Generado el ${formatGeneratedAt(new Date())} · Este comprobante no es una factura electrónica de venta ante la DIAN.`,
    y + 24,
    { size: 8, color: MUTED },
  );

  doc.end();
  return done;
}
