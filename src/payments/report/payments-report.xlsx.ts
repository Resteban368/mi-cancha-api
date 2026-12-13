import ExcelJS from 'exceljs';
import { LOGO_PNG_BASE64 } from '../../reports/report-assets.js';
import {
  formatGeneratedAt,
  KIND_LABELS,
  periodLabel,
  type PaymentsReport,
} from './payments-report.model.js';

const MONEY_FORMAT = '"$" #,##0.00';
const DATE_FORMAT = 'dd/mm/yyyy hh:mm';
const HEADER_ROWS = 6;

interface Col {
  header: string;
  key: string;
  width: number;
  align: 'left' | 'right' | 'center';
}

const DETAIL: Col[] = [
  { header: 'Fecha', key: 'date', width: 18, align: 'left' },
  { header: 'Cliente', key: 'customer', width: 26, align: 'left' },
  { header: 'Tipo', key: 'kind', width: 18, align: 'left' },
  { header: 'Detalle', key: 'detail', width: 30, align: 'left' },
  { header: 'Concepto', key: 'concept', width: 12, align: 'left' },
  { header: 'Método', key: 'method', width: 16, align: 'left' },
  { header: 'Referencia', key: 'reference', width: 18, align: 'left' },
  { header: 'Registró', key: 'registeredBy', width: 16, align: 'left' },
  { header: 'Cancha', key: 'court', width: 16, align: 'right' },
  { header: 'Consumo', key: 'products', width: 16, align: 'right' },
  { header: 'Total', key: 'amount', width: 16, align: 'right' },
];

/**
 * Informe de pagos en Excel: hoja «Pagos» con el detalle (números y fechas
 * reales para filtrar, con totales por fórmula) y hoja «Resumen» por método.
 */
export async function renderPaymentsXlsx(
  report: PaymentsReport,
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Mi Cancha';
  workbook.created = report.generatedAt;

  const sheet = workbook.addWorksheet('Pagos', {
    views: [{ state: 'frozen', ySplit: HEADER_ROWS }],
  });
  sheet.columns = DETAIL.map((c) => ({ key: c.key, width: c.width }));

  const logoId = workbook.addImage({
    base64: LOGO_PNG_BASE64,
    extension: 'png',
  });
  sheet.addImage(logoId, {
    tl: { col: 0, row: 0 },
    ext: { width: 150, height: 27 },
  });
  const titleCol = 8;
  sheet.getCell(1, titleCol).value = 'Informe de pagos';
  sheet.getCell(1, titleCol).font = { bold: true, size: 14 };
  sheet.getCell(2, titleCol).value = report.businessName;
  sheet.getCell(2, titleCol).font = {
    bold: true,
    size: 11,
    color: { argb: 'FF16A34A' },
  };
  sheet.getCell(3, titleCol).value = `Periodo: ${periodLabel(report)}`;
  sheet.getCell(3, titleCol).font = { bold: true, size: 10 };
  const filters = [
    report.filters.method && `Método: ${report.filters.method}`,
    report.filters.customer && `Cliente: ${report.filters.customer}`,
  ].filter(Boolean);
  if (filters.length > 0)
    sheet.getCell(4, titleCol).value = filters.join(' · ');
  sheet.getCell(5, titleCol).value =
    `Generado el ${formatGeneratedAt(report.generatedAt)}`;
  sheet.getCell(5, titleCol).font = { size: 9, color: { argb: 'FF64748B' } };
  sheet.getRow(1).height = 24;

  styleHead(sheet.getRow(HEADER_ROWS), DETAIL);

  report.rows.forEach((row, r) => {
    const excelRow = sheet.getRow(HEADER_ROWS + 1 + r);
    const values: Record<string, string | number | Date> = {
      date: row.receivedAt,
      customer: row.customer,
      kind: KIND_LABELS[row.kind],
      detail: row.detail,
      concept: row.concept,
      method: row.method,
      reference: row.reference,
      registeredBy: row.registeredBy,
      court: row.courtAmount,
      products: row.productsAmount,
      amount: row.amount,
    };
    DETAIL.forEach((c, i) => {
      const cell = excelRow.getCell(i + 1);
      cell.value = values[c.key];
      cell.alignment = { horizontal: c.align };
      if (c.key === 'date') cell.numFmt = DATE_FORMAT;
      if (['court', 'products', 'amount'].includes(c.key))
        cell.numFmt = MONEY_FORMAT;
    });
  });

  if (report.rows.length > 0) {
    const first = HEADER_ROWS + 1;
    const last = HEADER_ROWS + report.rows.length;
    const totalRow = sheet.getRow(last + 2);
    totalRow.font = { bold: true };
    totalRow.getCell(1).value =
      `Total · ${report.totals.count} ${report.totals.count === 1 ? 'pago' : 'pagos'}`;
    const sums: [string, number][] = [
      ['court', report.totals.courtAmount],
      ['products', report.totals.productsAmount],
      ['amount', report.totals.amount],
    ];
    for (const [key, result] of sums) {
      const index = DETAIL.findIndex((c) => c.key === key) + 1;
      const letter = sheet.getColumn(index).letter;
      const cell = totalRow.getCell(index);
      cell.value = {
        formula: `SUM(${letter}${first}:${letter}${last})`,
        result,
      };
      cell.numFmt = MONEY_FORMAT;
      cell.alignment = { horizontal: 'right' };
    }
    DETAIL.forEach((_c, i) => {
      totalRow.getCell(i + 1).border = {
        top: { style: 'thin', color: { argb: 'FF0F1B2D' } },
      };
    });
    sheet.autoFilter = {
      from: { row: HEADER_ROWS, column: 1 },
      to: { row: last, column: DETAIL.length },
    };
  }

  // Resumen: totales por método y devoluciones.
  const summary = workbook.addWorksheet('Resumen');
  const SUMMARY: Col[] = [
    { header: 'Método de pago', key: 'method', width: 28, align: 'left' },
    { header: 'Pagos', key: 'count', width: 10, align: 'right' },
    { header: 'Cancha', key: 'court', width: 18, align: 'right' },
    { header: 'Consumo', key: 'products', width: 18, align: 'right' },
    { header: 'Total', key: 'amount', width: 18, align: 'right' },
  ];
  summary.columns = SUMMARY.map((c) => ({ key: c.key, width: c.width }));
  summary.getCell(1, 1).value = `Totales por método · ${periodLabel(report)}`;
  summary.getCell(1, 1).font = { bold: true, size: 12 };
  styleHead(summary.getRow(3), SUMMARY);
  report.byMethod.forEach((m, r) => {
    const row = summary.getRow(4 + r);
    row.getCell(1).value = m.method;
    row.getCell(2).value = m.count;
    row.getCell(3).value = m.courtAmount;
    row.getCell(4).value = m.productsAmount;
    row.getCell(5).value = m.amount;
    [3, 4, 5].forEach((c) => (row.getCell(c).numFmt = MONEY_FORMAT));
  });
  const totalAt = 4 + report.byMethod.length + 1;
  const totals = summary.getRow(totalAt);
  totals.font = { bold: true };
  totals.getCell(1).value = 'Total recibido';
  totals.getCell(2).value = report.totals.count;
  totals.getCell(3).value = report.totals.courtAmount;
  totals.getCell(4).value = report.totals.productsAmount;
  totals.getCell(5).value = report.totals.amount;
  [3, 4, 5].forEach((c) => (totals.getCell(c).numFmt = MONEY_FORMAT));
  const refunded = summary.getRow(totalAt + 2);
  refunded.getCell(1).value =
    `Devoluciones (${report.totals.refundedCount}) · no suman al total`;
  refunded.getCell(5).value = report.totals.refundedAmount;
  refunded.getCell(5).numFmt = MONEY_FORMAT;

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function styleHead(row: ExcelJS.Row, columns: Col[]): void {
  columns.forEach((c, i) => {
    const cell = row.getCell(i + 1);
    cell.value = c.header;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF0F1B2D' },
    };
    cell.alignment = { horizontal: c.align, vertical: 'middle' };
  });
  row.height = 22;
}
