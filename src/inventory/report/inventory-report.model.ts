/**
 * Datos de un informe de inventario, ya listos para pintar. Los renderizadores
 * (PDF y Excel) solo reciben esto: no saben de Prisma ni de reglas del negocio.
 */
export const REPORT_TYPES = ['balance', 'valuation'] as const;
export type InventoryReportType = (typeof REPORT_TYPES)[number];

export const REPORT_FORMATS = ['pdf', 'xlsx'] as const;
export type InventoryReportFormat = (typeof REPORT_FORMATS)[number];

export interface InventoryReportRow {
  code: string;
  name: string;
  /** Símbolo de la unidad de presentación (und, L, kg…). */
  unit: string;
  quantity: number;
  /** Costo promedio por unidad; null = sin entradas registradas todavía. */
  unitCost: number | null;
  /** Cantidad × costo promedio. */
  costTotal: number;
  salePrice: number;
  /** Cantidad × precio de venta. */
  saleTotal: number;
}

export interface InventoryReport {
  type: InventoryReportType;
  /** Con precio de venta y valor total a precio de venta (solo en valoración). */
  includeSalePrice: boolean;
  businessName: string;
  generatedAt: Date;
  rows: InventoryReportRow[];
  totals: { costTotal: number; saleTotal: number };
}

export function reportTitle(type: InventoryReportType): string {
  return type === 'balance'
    ? 'Informe de saldo de inventario'
    : 'Informe de valoración de inventario';
}

/** Columnas del informe según su tipo, en el orden en que se muestran. */
export type ReportColumnKey =
  | 'code'
  | 'name'
  | 'unit'
  | 'quantity'
  | 'unitCost'
  | 'costTotal'
  | 'salePrice'
  | 'saleTotal';

export interface ReportColumn {
  key: ReportColumnKey;
  header: string;
  /** Peso relativo del ancho. */
  weight: number;
  align: 'left' | 'right' | 'center';
  kind: 'text' | 'quantity' | 'money';
}

export function reportColumns(report: InventoryReport): ReportColumn[] {
  const base: ReportColumn[] = [
    { key: 'code', header: 'Código', weight: 1.1, align: 'left', kind: 'text' },
    { key: 'name', header: 'Producto', weight: 3, align: 'left', kind: 'text' },
    {
      key: 'unit',
      header: 'Unidad',
      weight: 0.9,
      align: 'center',
      kind: 'text',
    },
    {
      key: 'quantity',
      header: 'Cantidad',
      weight: 1.1,
      align: 'right',
      kind: 'quantity',
    },
  ];
  if (report.type === 'balance') return base;
  const valuation: ReportColumn[] = [
    ...base,
    {
      key: 'unitCost',
      header: 'Costo unitario',
      weight: 1.4,
      align: 'right',
      kind: 'money',
    },
    {
      key: 'costTotal',
      header: 'Valor total',
      weight: 1.4,
      align: 'right',
      kind: 'money',
    },
  ];
  if (!report.includeSalePrice) return valuation;
  return [
    ...valuation,
    {
      key: 'salePrice',
      header: 'Precio de venta',
      weight: 1.4,
      align: 'right',
      kind: 'money',
    },
    {
      key: 'saleTotal',
      header: 'Valor total venta',
      weight: 1.5,
      align: 'right',
      kind: 'money',
    },
  ];
}

const quantityFormat = new Intl.NumberFormat('es-CO', {
  maximumFractionDigits: 3,
});
const moneyFormat = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  maximumFractionDigits: 2,
});
const dateTimeFormat = new Intl.DateTimeFormat('es-CO', {
  dateStyle: 'long',
  timeStyle: 'short',
  timeZone: 'America/Bogota',
});

export const formatQuantity = (value: number) => quantityFormat.format(value);
export const formatMoney = (value: number) => moneyFormat.format(value);
export const formatGeneratedAt = (date: Date) => dateTimeFormat.format(date);

/** Texto de una celda tal como se ve en el PDF. */
export function cellText(
  row: InventoryReportRow,
  column: ReportColumn,
): string {
  const value = row[column.key];
  if (value === null) return '—';
  if (column.kind === 'quantity') return formatQuantity(value as number);
  if (column.kind === 'money') return formatMoney(value as number);
  return String(value);
}

/** Nombre del archivo: saldo-inventario-mi-negocio-2026-12-13.pdf */
export function reportFilename(
  report: InventoryReport,
  format: InventoryReportFormat,
): string {
  const kind = report.type === 'balance' ? 'saldo' : 'valoracion';
  const slug = report.businessName
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const day = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
  }).format(report.generatedAt);
  return `${kind}-inventario-${slug || 'negocio'}-${day}.${format}`;
}
