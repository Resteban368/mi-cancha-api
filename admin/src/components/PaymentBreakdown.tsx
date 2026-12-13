import { formatCop } from '../lib/format';

export interface BreakdownData {
  planName: string | null;
  courts: number | null;
  months: number;
  planMonthly: number;
  salesModuleMonthly: number;
  discountMonthly: number;
  discountLabel: string | null;
  monthlyTotal?: number;
  totalDue: number;
  /** Lo que se pagó; si se indica, se muestra con la diferencia contra lo que tocaba. */
  paid?: number;
}

function Row({ label, value, strong, tone }: { label: string; value: string; strong?: boolean; tone?: 'warn' | 'ok' }) {
  return (
    <div className={`flex items-baseline justify-between gap-4 ${strong ? 'font-semibold text-fg' : 'text-fg-2'}`}>
      <span>{label}</span>
      <span className={`tabular ${tone === 'warn' ? 'text-warn' : tone === 'ok' ? 'text-accent-text' : ''}`}>{value}</span>
    </div>
  );
}

/** Detalle del cobro: plan, canchas, módulo, descuento, total por los meses y lo pagado. */
export function PaymentBreakdown({ data }: { data: BreakdownData }) {
  const { months } = data;
  const monthlyTotal = data.monthlyTotal ?? data.planMonthly + data.salesModuleMonthly - data.discountMonthly;
  const difference = data.paid === undefined ? null : data.paid - data.totalDue;
  const plural = months === 1 ? '1 mes' : `${months} meses`;
  return (
    <div className="flex flex-col gap-1.5 rounded-lg bg-surface-2 px-4 py-3 text-sm">
      <p className="mb-1 font-semibold text-fg">
        {data.planName ?? 'Sin plan'}
        {data.courts ? ` · ${data.courts} ${data.courts === 1 ? 'cancha' : 'canchas'}` : ''} · {plural}
      </p>
      <Row label="Plan (por mes)" value={formatCop(data.planMonthly)} />
      {data.salesModuleMonthly > 0 && (
        <Row label="Módulo Ventas e inventario (por mes)" value={formatCop(data.salesModuleMonthly)} />
      )}
      {data.discountMonthly > 0 && (
        <Row
          label={`Descuento (por mes)${data.discountLabel ? ` · ${data.discountLabel}` : ''}`}
          value={`− ${formatCop(data.discountMonthly)}`}
          tone="ok"
        />
      )}
      <Row label="Total por mes" value={formatCop(monthlyTotal)} />
      <div className="my-1 border-t border-border" />
      <Row label={`Total a pagar (${plural})`} value={formatCop(data.totalDue)} strong />
      {data.paid !== undefined && <Row label="Valor pagado" value={formatCop(data.paid)} strong />}
      {difference !== null && difference !== 0 && (
        <Row
          label={difference < 0 ? 'Faltó por pagar' : 'Pagó de más'}
          value={formatCop(Math.abs(difference))}
          tone={difference < 0 ? 'warn' : 'ok'}
        />
      )}
    </div>
  );
}
