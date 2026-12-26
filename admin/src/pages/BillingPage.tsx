import { useState } from 'react';
import { PaymentBreakdown } from '../components/PaymentBreakdown';
import { Link } from 'react-router';
import { StatTile } from '../components/charts/StatTile';
import { RegisterPaymentModal, type PaymentTarget } from '../components/RegisterPaymentModal';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  Input,
  Modal,
  PageHeader,
  Pagination,
  Select,
  Skeleton,
  Table,
  Td,
  Th,
} from '../components/ui';
import {
  PAYMENT_METHOD_LABELS,
  type BillingOverview,
  type DueClient,
  type DueState,
  type InactiveClient,
  type PaymentMethod,
  type SubscriptionPayment,
  type SubscriptionPaymentPage,
} from '../lib/billing-types';
import { apiBlob, errorMessage } from '../lib/api';
import { formatCop, formatDate, formatDateTime } from '../lib/format';
import { useToast } from '../lib/toast';
import { useApi, useDebounced } from '../lib/useApi';

type Tab = 'upcoming' | 'inactive' | 'payments';

const TABS: { id: Tab; label: string }[] = [
  { id: 'upcoming', label: 'Próximos a cobrar' },
  { id: 'inactive', label: 'Sin actividad' },
  { id: 'payments', label: 'Pagos registrados' },
];

const DUE_LABELS: Record<DueState, { label: string; tone: 'neutral' | 'success' | 'danger' | 'warn' }> = {
  DUE_SOON: { label: 'Por vencer', tone: 'warn' },
  GRACE: { label: 'En gracia', tone: 'warn' },
  EXPIRED: { label: 'Vencido', tone: 'danger' },
  TRIAL_ENDING: { label: 'Prueba por terminar', tone: 'neutral' },
  TRIAL_EXPIRED: { label: 'Prueba vencida', tone: 'danger' },
};

/** Número para wa.me: solo dígitos y, si son 10 (celular de Colombia), con el 57. */
function whatsappUrl(phone: string | null, text: string): string | null {
  const digits = phone?.replace(/\D/g, '') ?? '';
  if (digits.length < 10) return null;
  const number = digits.length === 10 ? `57${digits}` : digits;
  return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
}

function dueMessage(c: DueClient): string {
  const day = formatDate(c.dueDate);
  switch (c.state) {
    case 'EXPIRED':
    case 'TRIAL_EXPIRED':
      return `Hola ${c.ownerName}, tu plan de Mi Cancha (${c.businessName}) venció el ${day} y ya solo puedes consultar tu información. Escríbenos para renovarlo y seguir creando reservas y cobros.`;
    case 'GRACE':
      return `Hola ${c.ownerName}, tu plan de Mi Cancha (${c.businessName}) venció el ${day}. Tienes unos días de gracia; renuévalo para no perder el acceso.`;
    case 'TRIAL_ENDING':
      return `Hola ${c.ownerName}, tu prueba de Mi Cancha (${c.businessName}) termina el ${day}. ¿Te ayudamos a elegir tu plan para continuar?`;
    default:
      return `Hola ${c.ownerName}, tu plan de Mi Cancha (${c.businessName}) vence el ${day} (${formatCop(c.monthlyTotal)}). ¿Te comparto los datos para el pago?`;
  }
}

function inactiveMessage(c: InactiveClient): string {
  return `Hola ${c.ownerName}, soy de Mi Cancha. Notamos que ${c.businessName} lleva unos días sin movimiento. ¿Hay algo en lo que podamos ayudarte para sacarle más provecho?`;
}

function dueText(c: DueClient): string {
  if (c.daysLeft === 0) return 'Hoy';
  return c.daysLeft > 0 ? `En ${c.daysLeft} día(s)` : `Hace ${-c.daysLeft} día(s)`;
}

/** Cobros: pagos de suscripciones, próximos a cobrar y negocios que se están enfriando. */
export function BillingPage() {
  const [tab, setTab] = useState<Tab>('upcoming');
  const [dueDays, setDueDays] = useState(7);
  const [inactiveDays, setInactiveDays] = useState(14);
  const [paying, setPaying] = useState<PaymentTarget | 'pick' | null>(null);
  const [paymentsVersion, setPaymentsVersion] = useState(0);

  const overview = useApi<BillingOverview>(
    `/admin/billing/overview?dueDays=${dueDays}&inactiveDays=${inactiveDays}`,
  );
  const data = overview.data;

  return (
    <>
      <PageHeader
        title="Cobros"
        description="Registra los pagos de las suscripciones, mira a quién toca cobrarle y detecta negocios sin actividad antes de que cancelen."
        actions={
          <Button variant="primary" onClick={() => setPaying('pick')}>
            Registrar pago
          </Button>
        }
      />
      {overview.error && <ErrorBanner message={overview.error} onRetry={overview.reload} />}

      <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile
          label="Por vencer"
          value={data ? String(data.summary.dueSoon + data.summary.trialEnding) : '—'}
          detail={data && `${data.summary.trialEnding} en prueba · próximos ${dueDays} días`}
        />
        <StatTile
          label="En gracia o vencidos"
          value={data ? String(data.summary.inGrace + data.summary.expired) : '—'}
          detail={data && `${data.summary.inGrace} en gracia · ${data.summary.expired} sin acceso`}
        />
        <StatTile
          label="Sin actividad"
          value={data ? String(data.summary.inactive) : '—'}
          detail={`Sin movimiento hace ${inactiveDays}+ días o sin canchas`}
        />
        <StatTile
          label="Cobrado este mes"
          value={data ? formatCop(data.summary.collectedThisMonth) : '—'}
          detail={data && `Por cobrar (planes de pago): ${formatCop(data.summary.expectedDue)}`}
        />
      </div>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" className="flex gap-1 rounded-lg bg-surface-2 p-1">
          {TABS.map(({ id, label }) => (
            <button
              key={id}
              role="tab"
              type="button"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${
                tab === id ? 'bg-surface text-fg shadow-sm' : 'text-fg-2 hover:text-fg'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {tab === 'upcoming' && (
          <Select aria-label="Rango" className="h-9 w-48" value={dueDays} onChange={(e) => setDueDays(Number(e.target.value))}>
            {[7, 15, 30].map((d) => (
              <option key={d} value={d}>
                Vencen en {d} días
              </option>
            ))}
          </Select>
        )}
        {tab === 'inactive' && (
          <Select
            aria-label="Días sin actividad"
            className="h-9 w-56"
            value={inactiveDays}
            onChange={(e) => setInactiveDays(Number(e.target.value))}
          >
            {[7, 14, 30, 60].map((d) => (
              <option key={d} value={d}>
                Sin actividad hace {d}+ días
              </option>
            ))}
          </Select>
        )}
      </div>

      {tab === 'upcoming' && (
        <UpcomingTable rows={data?.upcoming} loading={overview.loading && !data} onPay={setPaying} />
      )}
      {tab === 'inactive' && <InactiveTable rows={data?.inactive} loading={overview.loading && !data} />}
      {tab === 'payments' && <PaymentsTable key={paymentsVersion} />}

      <RegisterPaymentModal
        target={paying}
        onClose={() => setPaying(null)}
        onSaved={() => {
          overview.reload();
          setPaymentsVersion((v) => v + 1);
        }}
      />
    </>
  );
}

function RowSkeleton() {
  return (
    <div className="flex flex-col gap-2 p-5">
      <Skeleton className="h-8" />
      <Skeleton className="h-8" />
      <Skeleton className="h-8" />
    </div>
  );
}

function ClientCell({ id, name, owner }: { id: string; name: string; owner: string }) {
  return (
    <Td>
      <Link to={`/clientes/${id}`} className="font-medium text-fg hover:underline">
        {name}
      </Link>
      <span className="block text-xs text-fg-3">{owner}</span>
    </Td>
  );
}

function WhatsAppButton({ phone, text, label }: { phone: string | null; text: string; label: string }) {
  const url = whatsappUrl(phone, text);
  return (
    <Button size="sm" disabled={!url} title={url ? undefined : 'El cliente no tiene un celular válido'} onClick={() => url && window.open(url, '_blank', 'noopener')}>
      {label}
    </Button>
  );
}

function UpcomingTable({
  rows,
  loading,
  onPay,
}: {
  rows: DueClient[] | undefined;
  loading: boolean;
  onPay: (target: PaymentTarget) => void;
}) {
  return (
    <Card>
      {loading ? (
        <RowSkeleton />
      ) : !rows || rows.length === 0 ? (
        <EmptyState title="Nadie por cobrar en este rango">Cuando un plan esté por vencer aparecerá aquí.</EmptyState>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Cliente</Th>
              <Th>Plan</Th>
              <Th>Vence</Th>
              <Th>Estado</Th>
              <Th align="right">Al mes</Th>
              <Th>Último pago</Th>
              <Th align="right">Acciones</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => {
              const trial = c.state === 'TRIAL_ENDING' || c.state === 'TRIAL_EXPIRED';
              const { label, tone } = DUE_LABELS[c.state];
              return (
                <tr key={c.businessId}>
                  <ClientCell id={c.businessId} name={c.businessName} owner={c.ownerName} />
                  <Td>{c.planName}</Td>
                  <Td>
                    {formatDate(c.dueDate)}
                    <span className="block text-xs text-fg-3">{dueText(c)}</span>
                  </Td>
                  <Td>
                    <Badge tone={tone}>{label}</Badge>
                  </Td>
                  <Td align="right">{trial ? '—' : formatCop(c.monthlyTotal)}</Td>
                  <Td>{c.lastPaymentAt ? formatDate(c.lastPaymentAt) : 'Nunca'}</Td>
                  <Td align="right">
                    <div className="flex justify-end gap-2">
                      <WhatsAppButton phone={c.phone} text={dueMessage(c)} label="WhatsApp" />
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() =>
                          onPay({ businessId: c.businessId, businessName: c.businessName })
                        }
                      >
                        Registrar pago
                      </Button>
                    </div>
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      )}
    </Card>
  );
}

const REASON_LABELS = { NO_ACTIVITY: 'Sin movimiento', NO_COURTS: 'Sin canchas activas' } as const;

function InactiveTable({ rows, loading }: { rows: InactiveClient[] | undefined; loading: boolean }) {
  const last = (iso: string | null) => (iso ? formatDate(iso) : '—');
  return (
    <Card>
      {loading ? (
        <RowSkeleton />
      ) : !rows || rows.length === 0 ? (
        <EmptyState title="Todos los negocios tienen actividad">Aquí verás los que se enfrían.</EmptyState>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Cliente</Th>
              <Th>Plan</Th>
              <Th align="right">Días sin actividad</Th>
              <Th>Última reserva</Th>
              <Th>Última venta</Th>
              <Th>Último ingreso</Th>
              <Th>Motivo</Th>
              <Th align="right">Acciones</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.businessId}>
                <ClientCell id={c.businessId} name={c.businessName} owner={c.ownerName} />
                <Td>
                  {c.planName}
                  {c.isTrial && <span className="block text-xs text-fg-3">En prueba</span>}
                  <span className="block text-xs text-fg-3">Vence {formatDate(c.nextPayment)}</span>
                </Td>
                <Td align="right">{c.daysInactive}</Td>
                <Td>{last(c.lastReservationAt)}</Td>
                <Td>{last(c.lastSaleAt)}</Td>
                <Td>{c.lastLoginAt ? formatDateTime(c.lastLoginAt) : '—'}</Td>
                <Td>
                  <div className="flex flex-wrap gap-1">
                    {c.reasons.map((r) => (
                      <Badge key={r} tone="warn">
                        {REASON_LABELS[r]}
                      </Badge>
                    ))}
                  </div>
                </Td>
                <Td align="right">
                  <WhatsAppButton phone={c.phone} text={inactiveMessage(c)} label="WhatsApp" />
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </Card>
  );
}

const PAGE_SIZE = 20;

function PaymentsTable() {
  const [search, setSearch] = useState('');
  const [method, setMethod] = useState<PaymentMethod | ''>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const debounced = useDebounced(search, 300);

  const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  if (debounced.trim()) params.set('search', debounced.trim());
  if (method) params.set('method', method);
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  const payments = useApi<SubscriptionPaymentPage>(`/admin/billing/payments?${params}`);
  const data = payments.data;
  const notify = useToast();
  const [detail, setDetail] = useState<SubscriptionPayment | null>(null);
  const [downloading, setDownloading] = useState(false);

  // El informe usa los mismos filtros que la lista, sin paginar.
  async function downloadReport() {
    const filters = new URLSearchParams();
    if (debounced.trim()) filters.set('search', debounced.trim());
    if (method) filters.set('method', method);
    if (from) filters.set('from', from);
    if (to) filters.set('to', to);
    setDownloading(true);
    try {
      const { blob, filename } = await apiBlob(`/admin/billing/payments/report?${filters}`);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename ?? 'cobros-mi-cancha.pdf';
      link.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      notify(errorMessage(e), 'danger');
    } finally {
      setDownloading(false);
    }
  }

  return (
    <Card>
      <div className="flex flex-wrap items-end gap-3 border-b border-border px-5 py-4">
        <Input
          aria-label="Buscar"
          placeholder="Cliente, referencia o cuenta"
          className="h-9 w-64"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
        <Select
          aria-label="Método"
          className="h-9 w-52"
          value={method}
          onChange={(e) => {
            setMethod(e.target.value as PaymentMethod | '');
            setPage(1);
          }}
        >
          <option value="">Todos los métodos</option>
          {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((m) => (
            <option key={m} value={m}>
              {PAYMENT_METHOD_LABELS[m]}
            </option>
          ))}
        </Select>
        <Input aria-label="Desde" type="date" className="h-9 w-40" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} />
        <Input aria-label="Hasta" type="date" className="h-9 w-40" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} />
        <div className="ml-auto flex items-center gap-3">
          {data && (
            <p className="tabular text-sm text-fg-2">
              Total del filtro: <strong className="text-fg">{formatCop(data.totalAmount)}</strong>
            </p>
          )}
          <Button size="sm" loading={downloading} onClick={() => void downloadReport()}>
            Descargar PDF
          </Button>
        </div>
      </div>
      {payments.error && <ErrorBanner message={payments.error} onRetry={payments.reload} />}
      {!data ? (
        <RowSkeleton />
      ) : data.items.length === 0 ? (
        <EmptyState title="Sin pagos registrados">Registra el primero con el botón «Registrar pago».</EmptyState>
      ) : (
        <>
          <Table>
            <thead>
              <tr>
                <Th>Fecha</Th>
                <Th>Cliente</Th>
                <Th>Plan</Th>
                <Th align="right">Valor</Th>
                <Th>Método</Th>
                <Th>Cuenta</Th>
                <Th>Referencia</Th>
                <Th>Cubre</Th>
                <Th align="right">Detalle</Th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((p) => (
                <tr key={p.id}>
                  <Td>{formatDate(p.paidAt)}</Td>
                  <Td>
                    <Link to={`/clientes/${p.businessId}`} className="font-medium text-fg hover:underline">
                      {p.businessName}
                    </Link>
                    {p.note && <span className="block text-xs text-fg-3">{p.note}</span>}
                  </Td>
                  <Td>
                    {p.planName}
                    {p.courts ? <span className="block text-xs text-fg-3">{p.courts} {p.courts === 1 ? 'cancha' : 'canchas'}</span> : null}
                  </Td>
                  <Td align="right">
                    {formatCop(p.amount)}
                    {p.totalDue > 0 && p.totalDue !== p.amount && (
                      <span className="block text-xs text-fg-3">tocaba {formatCop(p.totalDue)}</span>
                    )}
                  </Td>
                  <Td>{PAYMENT_METHOD_LABELS[p.method]}</Td>
                  <Td>{p.account ?? '—'}</Td>
                  <Td>{p.reference ?? '—'}</Td>
                  <Td>
                    {p.months} mes(es)
                    <span className="block text-xs text-fg-3">hasta {formatDate(p.periodEnd)}</span>
                  </Td>
                  <Td align="right">
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="ghost" onClick={() => setDetail(p)}>
                        Ver
                      </Button>
                      <InvoiceButton payment={p} variant="ghost" />
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
          <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onChange={setPage} />
        </>
      )}
      <PaymentDetailModal payment={detail} onClose={() => setDetail(null)} />
    </Card>
  );
}

/** Descarga el comprobante en PDF de un pago, para enviárselo al cliente. */
function InvoiceButton({ payment, variant }: { payment: SubscriptionPayment; variant?: 'ghost' }) {
  const notify = useToast();
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    try {
      const { blob, filename } = await apiBlob(`/admin/billing/payments/${payment.id}/invoice`);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename ?? 'comprobante-mi-cancha.pdf';
      link.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      notify(errorMessage(e), 'danger');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button size="sm" variant={variant} loading={busy} onClick={() => void download()}>
      {variant ? 'PDF' : 'Descargar comprobante'}
    </Button>
  );
}

/** Detalle de un pago: plan, canchas, descuento, lo que tocaba pagar y lo que se pagó. */
function PaymentDetailModal({ payment, onClose }: { payment: SubscriptionPayment | null; onClose: () => void }) {
  return (
    <Modal open={payment !== null} title="Detalle del pago" description={payment?.businessName} onClose={onClose}>
      {payment && (
        <div className="flex flex-col gap-4">
          {payment.totalDue > 0 ? (
            <PaymentBreakdown data={{ ...payment, paid: payment.amount }} />
          ) : (
            <p className="rounded-lg bg-surface-2 px-3 py-2 text-sm text-fg-2">
              Este pago se registró antes del desglose: solo se guardó el valor pagado ({formatCop(payment.amount)}) por{' '}
              {payment.months} mes(es) del plan {payment.planName}.
            </p>
          )}
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            <dt className="text-fg-3">Fecha</dt>
            <dd className="text-fg">{formatDate(payment.paidAt)}</dd>
            <dt className="text-fg-3">Método</dt>
            <dd className="text-fg">{PAYMENT_METHOD_LABELS[payment.method]}</dd>
            <dt className="text-fg-3">Cuenta</dt>
            <dd className="text-fg">{payment.account ?? '—'}</dd>
            <dt className="text-fg-3">Referencia</dt>
            <dd className="text-fg">{payment.reference ?? '—'}</dd>
            <dt className="text-fg-3">Cubre</dt>
            <dd className="text-fg">
              {formatDate(payment.periodStart)} a {formatDate(payment.periodEnd)}
            </dd>
            {payment.note && (
              <>
                <dt className="text-fg-3">Nota</dt>
                <dd className="text-fg">{payment.note}</dd>
              </>
            )}
          </dl>
          <div className="flex justify-end gap-2">
            <InvoiceButton payment={payment} />
            <Button onClick={onClose}>Cerrar</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
