import ExcelJS from 'exceljs';
import { LOGO_PNG_BASE64 } from '../../reports/report-assets.js';
import {
  formatGeneratedAt,
  reportColumns,
  reportTitle,
  type InventoryReport,
  type ReportColumn,
} from './inventory-report.model.js';

const MONEY_FORMAT = '"$" #,##0.00';
const QUANTITY_FORMAT = '#,##0.###';
/** Filas que ocupan el logo y el encabezado antes de la tabla. */
const HEADER_ROWS = 5;

/**
 * Informe en Excel: mismas columnas que el PDF, con números reales (no texto)
 * para que el usuario pueda filtrar y sumar, y una fila de totales con fórmulas.
 */
export async function renderInventoryXlsx(
  report: InventoryReport,
): Promise<Buffer> {
  const columns = reportColumns(report);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Mi Cancha';
  workbook.created = report.generatedAt;
  const sheet = workbook.addWorksheet(
    report.type === 'balance' ? 'Saldo' : 'Valoración',
    { views: [{ state: 'frozen', ySplit: HEADER_ROWS }] },
  );
  sheet.columns = columns.map((c) => ({ key: c.key, width: widthOf(c) }));

  const logoId = workbook.addImage({
    base64: LOGO_PNG_BASE64,
    extension: 'png',
  });
  sheet.addImage(logoId, {
    tl: { col: 0, row: 0 },
    ext: { width: 150, height: 27 },
  });
  const last = columns.length;
  sheet.getCell(1, Math.max(last - 2, 2)).value = reportTitle(report.type);
  sheet.getCell(2, Math.max(last - 2, 2)).value = report.businessName;
  sheet.getCell(3, Math.max(last - 2, 2)).value =
    `Generado el ${formatGeneratedAt(report.generatedAt)}`;
  sheet.getCell(1, Math.max(last - 2, 2)).font = { bold: true, size: 14 };
  sheet.getCell(2, Math.max(last - 2, 2)).font = {
    bold: true,
    size: 11,
    color: { argb: 'FF16A34A' },
  };
  sheet.getCell(3, Math.max(last - 2, 2)).font = {
    size: 9,
    color: { argb: 'FF64748B' },
  };
  sheet.getRow(1).height = 24;

  const head = sheet.getRow(HEADER_ROWS);
  columns.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    cell.value = c.header;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF0F1B2D' },
    };
    cell.alignment = { horizontal: c.align, vertical: 'middle' };
  });
  head.height = 22;

  report.rows.forEach((row, r) => {
    const excelRow = sheet.getRow(HEADER_ROWS + 1 + r);
    columns.forEach((c, i) => {
      const cell = excelRow.getCell(i + 1);
      cell.value = row[c.key];
      cell.alignment = { horizontal: c.align };
      if (c.kind === 'money') cell.numFmt = MONEY_FORMAT;
      if (c.kind === 'quantity') cell.numFmt = QUANTITY_FORMAT;
    });
  });

  if (report.rows.length > 0) {
    const first = HEADER_ROWS + 1;
    const lastRow = HEADER_ROWS + report.rows.length;
    const totalRow = sheet.getRow(lastRow + 2);
    totalRow.font = { bold: true };
    columns.forEach((c, i) => {
      const cell = totalRow.getCell(i + 1);
      const letter = sheet.getColumn(i + 1).letter;
      if (c.key === 'name') {
        cell.value = `Total · ${report.rows.length} ${
          report.rows.length === 1 ? 'producto' : 'productos'
        }`;
      } else if (c.key === 'costTotal' || c.key === 'saleTotal') {
        cell.value = {
          formula: `SUM(${letter}${first}:${letter}${lastRow})`,
          result: report.totals[c.key],
        };
        cell.numFmt = MONEY_FORMAT;
        cell.alignment = { horizontal: 'right' };
      }
      cell.border = { top: { style: 'thin', color: { argb: 'FF0F1B2D' } } };
    });
  }

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function widthOf(column: ReportColumn): number {
  return Math.round(column.weight * 9) + 4;
}
