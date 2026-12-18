import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { StatTile } from '../components/charts/StatTile';
import { ClientCourts } from '../components/ClientCourts';
import { ClientCover } from '../components/ClientCover';
import { DeleteClientModal, EditBusinessModal, EditOwnerModal, WipeClientDataModal } from '../components/ClientEditDialogs';
import { ClientCustomers } from '../components/ClientCustomers';
import { ClientLocationMap } from '../components/ClientLocationMap';
import { ClientModules } from '../components/ClientModules';
import { ClientOnlineBooking } from '../components/ClientOnlineBooking';
import { ClientSupportAccess } from '../components/ClientSupportAccess';
import { NewReservationModal } from '../components/NewReservation';
import { CancelReservationModal, RefundsCard } from '../components/ReservationCancel';
import { ArrowLeftIcon, EditIcon, MapPinIcon, PlusIcon, TrashIcon } from '../components/icons';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  Input,
  Select,
  Skeleton,
  Switch,
  Table,
  Td,
  Th,
  TrialBadge,
} from '../components/ui';
import { api, errorMessage } from '../lib/api';
import {
  formatCop,
  formatDate,
  formatDateTime,
  formatMoney,
  formatNumber,
  formatTime,
  PAYMENT_CONCEPT_LABELS,
  PAYMENT_STATUS,
  RESERVATION_SOURCE,
  RESERVATION_STATUS,
} from '../lib/format';
import { useToast } from '../lib/toast';
import type { ClientDetail, Plan } from '../lib/types';
import { useApi } from '../lib/useApi';

export function ClientDetailPage() {
  const { id } = useParams<{ id: string }>();
  const client = useApi<ClientDetail>(`/admin/clients/${id}`);
  const plans = useApi<Plan[]>('/admin/plans');

  return (
    <>
      <Link
        to="/clientes"
        className="mb-4 inline-flex items-center gap-1.5 text-sm text-fg-2 hover:text-fg"
      >
        <ArrowLeftIcon /> Clientes
      </Link>

      {client.error && <ErrorBanner message={client.error} onRetry={client.reload} />}

      {client.loading && !client.data ? (
        <div className="flex flex-col gap-4">
          <Skeleton className="h-10 w-72" />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-28" />
            ))}
          </div>
          <Skeleton className="h-64" />
        </div>
      ) : (
        client.data && (
          <ClientDetailView data={client.data} plans={plans.data ?? []} onChanged={client.reload} />
        )
      )}
    </>
  );
}

function ClientDetailView({
  data,
  plans,
  onChanged,
}: {
  data: ClientDetail;
  plans: Plan[];
  onChanged: () => void;
}) {
  const { owner, subscription, stats } = data;
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<'business' | 'owner' | 'delete' | 'wipe' | null>(null);
  const [cancelling, setCancelling] = useState<ClientDetail['recentReservations'][number] | null>(null);
  const [version, setVersion] = useState(0);
  const refresh = () => {
    setVersion((v) => v + 1);
    onChanged();
  };
  const activeCourts = data.courts.filter((c) => c.isActive).length;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold tracking-tight text-fg">{data.name}</h1>
        {subscription?.trialEndsAt && subscription.isActive ? (
          <TrialBadge trial={subscription} />
        ) : (
          <Badge tone={subscription?.isActive ? 'success' : 'warn'}>
            {subscription ? (subscription.isActive ? 'Activo' : 'Suspendido') : 'Sin plan'}
          </Badge>
        )}
        <p className="w-full text-sm text-fg-2">
          Cliente desde el {formatDate(data.createdAt)} · perfil actualizado el{' '}
          {formatDate(data.updatedAt)}
        </p>
      </header>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile
          label="Reservas (30 días)"
          value={formatNumber(stats.reservationsLast30Days)}
          detail={`${formatNumber(stats.reservationsTotal)} en total`}
        />
        <StatTile
          label="Próximas reservas"
          value={formatNumber(stats.upcomingReservations)}
          detail="Confirmadas desde hoy"
        />
        <StatTile
          label="Pagos aprobados (30 días)"
          value={formatCop(stats.approvedRevenueLast30Days)}
          detail="Lo que recibió el negocio"
        />
        <StatTile
          label="Pagos por validar"
          value={formatNumber(stats.pendingPayments)}
          detail="Pendientes de aprobar o rechazar"
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card
          title="Negocio"
          className="lg:col-span-2"
          actions={
            <Button size="sm" onClick={() => setEditing('business')}>
              <EditIcon width={14} height={14} /> Editar
            </Button>
          }
        >
          <div className="grid gap-5 p-5 sm:grid-cols-[200px_1fr]">
            <ClientCover client={data} onChanged={refresh} />
            <dl className="grid content-start gap-4">
              <Detail label="Dirección">
                <span className="inline-flex items-start gap-1.5">
                  <span className="mt-0.5 text-fg-3">
                    <MapPinIcon width={16} height={16} />
                  </span>
                  {data.address} · {data.neighborhood}
                </span>
              </Detail>
              <Detail label="Ciudad">
                {data.city ? (
                  `${data.city.name}, ${data.city.department.name}`
                ) : (
                  <span className="text-fg-3">Sin ciudad: edítala en la ubicación del negocio</span>
                )}
              </Detail>
              <Detail label="Descripción">
                {data.description ?? <span className="text-fg-3">Sin descripción</span>}
              </Detail>
              <Detail label="Servicios">
                {data.amenities.length ? (
                  <div className="flex flex-wrap gap-1.5">
                    {data.amenities.map((a) => (
                      <Badge key={a.code}>{a.name}</Badge>
                    ))}
                  </div>
                ) : (
                  <span className="text-fg-3">No ha marcado servicios</span>
                )}
              </Detail>
            </dl>
          </div>
        </Card>

        <Card
          title="Responsable"
          actions={
            <Button size="sm" onClick={() => setEditing('owner')}>
              <EditIcon width={14} height={14} /> Editar
            </Button>
          }
        >
          <dl className="grid gap-4 p-5">
            <Detail label="Nombre">{owner.fullName}</Detail>
            <Detail label="Email">
              {owner.email ? (
                <a href={`mailto:${owner.email}`} className="break-all text-accent-text hover:underline">
                  {owner.email}
                </a>
              ) : (
                '—'
              )}
            </Detail>
            <Detail label="Teléfono">
              {owner.phone ? (
                <a href={`tel:${owner.phone}`} className="text-accent-text hover:underline">
                  {owner.phone}
                </a>
              ) : (
                '—'
              )}
            </Detail>
            <Detail label="Cuenta">
              <span className="inline-flex flex-wrap items-center gap-2">
                <Badge tone={owner.verified ? 'success' : 'warn'}>
                  {owner.verified ? 'Verificada' : 'Sin verificar'}
                </Badge>
                <span className="text-xs text-fg-3">creada el {formatDate(owner.createdAt)}</span>
              </span>
            </Detail>
          </dl>
        </Card>
      </div>

      <ClientLocationMap client={data} onChanged={refresh} />

      <SubscriptionCard
        client={data}
        plans={plans}
        activeCourts={activeCourts}
        onChanged={onChanged}
      />

      <ClientModules client={data} onChanged={onChanged} />

      <ClientOnlineBooking clientId={data.id} />

      <ClientCourts
        clientId={data.id}
        courtLimit={subscription?.plan.courtLimit ?? null}
        onChanged={onChanged}
      />

      <ClientCustomers key={`cust-${version}`} clientId={data.id} onChanged={refresh} />

      <div className="flex flex-col gap-6">
        <Card
          title="Últimas reservas"
          description="Las 10 más recientes por fecha de juego"
          actions={
            <Button variant="primary" size="sm" onClick={() => setCreating(true)}>
              <PlusIcon /> Nueva reserva
            </Button>
          }
        >
          {data.recentReservations.length === 0 ? (
            <EmptyState title="Sin reservas todavía" />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Fecha</Th>
                  <Th>Cliente</Th>
                  <Th>Hecha por</Th>
                  <Th align="right">Valor</Th>
                  <Th>Estado</Th>
                  <Th>
                    <span className="sr-only">Acciones</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {data.recentReservations.map((r) => {
                  const status = RESERVATION_STATUS[r.status];
                  const source = RESERVATION_SOURCE[r.source];
                  return (
                    <tr key={r.id}>
                      <Td className="whitespace-nowrap">
                        <p>{formatDateTime(r.start)}</p>
                        <p className="text-xs text-fg-3">
                          hasta {formatTime(r.end)} · {r.courtName}
                        </p>
                      </Td>
                      <Td>{r.customerName}</Td>
                      <Td>
                        <Badge tone={source?.tone}>{source?.label ?? r.source}</Badge>
                      </Td>
                      <Td align="right" className="tabular">
                        {formatMoney(r.totalPrice, r.currency)}
                      </Td>
                      <Td>
                        <Badge tone={status?.tone}>{status?.label ?? r.status}</Badge>
                        {r.cancellationReason && (
                          <p className="mt-1 max-w-56 text-xs text-fg-3">{r.cancellationReason}</p>
                        )}
                      </Td>
                      <Td align="right">
                        {r.status === 'CONFIRMED' && (
                          <Button size="sm" variant="ghost" onClick={() => setCancelling(r)}>
                            Cancelar
                          </Button>
                        )}
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          )}
        </Card>

        <Card title="Últimos pagos" description="Los 10 más recientes">
          {data.recentPayments.length === 0 ? (
            <EmptyState title="Sin pagos todavía" />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Fecha</Th>
                  <Th>Cliente</Th>
                  <Th align="right">Monto</Th>
                  <Th>Estado</Th>
                </tr>
              </thead>
              <tbody>
                {data.recentPayments.map((p) => {
                  const status = PAYMENT_STATUS[p.status];
                  return (
                    <tr key={p.id}>
                      <Td className="whitespace-nowrap">{formatDateTime(p.receivedAt)}</Td>
                      <Td>
                        <p>{p.customerName}</p>
                        <p className="text-xs text-fg-3">
                          {p.method} · {PAYMENT_CONCEPT_LABELS[p.concept] ?? p.concept}
                        </p>
                      </Td>
                      <Td align="right" className="tabular">
                        {formatCop(p.amount)}
                      </Td>
                      <Td>
                        <Badge tone={status?.tone}>{status?.label ?? p.status}</Badge>
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          )}
        </Card>
        <RefundsCard clientId={data.id} version={version} />
      </div>

      <ClientSupportAccess clientId={data.id} />

      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-danger/40 bg-surface px-5 py-4">
        <div>
          <h2 className="text-base font-semibold text-danger">Limpiar datos</h2>
          <p className="mt-0.5 text-sm text-fg-3">
            Borra reservas, pagos, ventas, caja, inventario, cupones y clientes para que el negocio empiece desde cero.
            No se puede deshacer.
          </p>
        </div>
        <Button variant="danger" onClick={() => setEditing('wipe')}>
          <TrashIcon width={14} height={14} /> Limpiar datos
        </Button>
      </section>

      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-danger/40 bg-surface px-5 py-4">
        <div>
          <h2 className="text-base font-semibold text-danger">Eliminar cliente</h2>
          <p className="mt-0.5 text-sm text-fg-3">
            Borra el negocio, sus datos y la cuenta del responsable. No se puede deshacer.
          </p>
        </div>
        <Button variant="danger" onClick={() => setEditing('delete')}>
          <TrashIcon width={14} height={14} /> Eliminar cliente
        </Button>
      </section>

      {editing === 'business' && (
        <EditBusinessModal
          open
          client={data}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            onChanged();
          }}
        />
      )}
      {editing === 'owner' && (
        <EditOwnerModal
          open
          client={data}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            onChanged();
          }}
        />
      )}
      {editing === 'delete' && <DeleteClientModal open client={data} onClose={() => setEditing(null)} />}
      {editing === 'wipe' && (
        <WipeClientDataModal
          client={data}
          onClose={() => setEditing(null)}
          onWiped={() => {
            setEditing(null);
            refresh();
          }}
        />
      )}

      {creating && (
        <NewReservationModal
          clientId={data.id}
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            refresh();
          }}
        />
      )}
      {cancelling && (
        <CancelReservationModal
          clientId={data.id}
          reservation={cancelling}
          onClose={() => setCancelling(null)}
          onCancelled={() => {
            setCancelling(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}

function SubscriptionCard({
  client,
  plans,
  activeCourts,
  onChanged,
}: {
  client: ClientDetail;
  plans: Plan[];
  activeCourts: number;
  onChanged: () => void;
}) {
  const notify = useToast();
  const [busy, setBusy] = useState(false);
  const subscription = client.subscription;
  const isCustom = subscription?.plan.isCustom ?? false;
  // 'auto' sigue lo que diga la suscripción actual; 'custom'/'catalog' fuerzan
  // la otra vista (para crear uno nuevo o volver al catálogo).
  const [mode, setMode] = useState<'auto' | 'custom' | 'catalog'>('auto');
  const showCustomForm = mode === 'custom' || (mode === 'auto' && isCustom);
  // Parte de los meses que ya tiene contratados y se vuelve a alinear si la
  // suscripción cambia (renovar, cambiar de plan).
  const contracted = subscription?.months ?? 1;
  const [months, setMonths] = useState(contracted);
  const [syncedMonths, setSyncedMonths] = useState(contracted);
  if (syncedMonths !== contracted) {
    setSyncedMonths(contracted);
    setMonths(contracted);
  }
  const monthOptions = [...new Set([1, 2, 3, 6, 12, 24, contracted])].sort((x, y) => x - y);

  // Los planes a medida de otros negocios no se ofrecen aquí.
  const catalogPlans = plans.filter((plan) => !plan.isCustom);
  const currentPlan = catalogPlans.find((plan) => plan.id === subscription?.plan.id);

  async function update(body: {
    planId?: string;
    courts?: number;
    months?: number;
    isActive?: boolean;
    discountType?: 'PERCENT' | 'AMOUNT' | null;
    discountValue?: number;
    discountReason?: string | null;
  }) {
    setBusy(true);
    try {
      await api(`/admin/clients/${client.id}/subscription`, { method: 'PATCH', body });
      notify(
        body.discountType !== undefined
          ? body.discountType === null
            ? `Descuento de ${client.name} quitado`
            : `Descuento de ${client.name} guardado`
          : body.months !== undefined && body.planId === undefined
          ? `Plan de ${client.name} renovado por ${body.months} mes(es)`
          : body.isActive === undefined
          ? `Plan de ${client.name} actualizado`
          : `${client.name} ${body.isActive ? 'reactivado' : 'suspendido'}`,
      );
      setMode('auto');
      onChanged();
    } catch (e) {
      notify(errorMessage(e), 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function saveCustomPlan(courtLimit: number, monthlyPrice: number) {
    setBusy(true);
    try {
      await api(`/admin/clients/${client.id}/custom-plan`, {
        method: 'POST',
        body: { courtLimit, monthlyPrice },
      });
      notify(`Plan personalizado de ${client.name} actualizado`);
      setMode('auto');
      onChanged();
    } catch (e) {
      notify(errorMessage(e), 'danger');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card
      title="Suscripción"
      actions={
        subscription && (
          <div className="flex items-center gap-2 text-sm text-fg-2">
            {subscription.isActive ? 'Activo' : 'Suspendido'}
            <Switch
              checked={subscription.isActive}
              disabled={busy}
              label={subscription.isActive ? 'Suspender cliente' : 'Reactivar cliente'}
              onChange={(isActive) => update({ isActive })}
            />
          </div>
        )
      }
    >
      <dl className="grid gap-5 p-5 sm:grid-cols-2 lg:grid-cols-4">
        <Detail label="Plan">
          {showCustomForm ? (
            <CustomPlanFields
              key={subscription?.plan.id ?? 'new'}
              initialCourtLimit={isCustom ? subscription!.plan.courtLimit : 1}
              initialMonthlyPrice={isCustom ? subscription!.plan.monthlyPrice : 0}
              busy={busy}
              onCancel={!isCustom ? () => setMode('auto') : undefined}
              onSwitchToCatalog={isCustom ? () => setMode('catalog') : undefined}
              onSave={saveCustomPlan}
            />
          ) : (
            <>
              <Select
                aria-label={`Plan de ${client.name}`}
                className="mt-1 h-9"
                value={subscription?.plan.id ?? ''}
                disabled={busy || catalogPlans.length === 0}
                onChange={(e) => update({ planId: e.target.value, months })}
              >
                {!subscription && <option value="">Sin plan</option>}
                {catalogPlans.map((plan) => (
                  <option key={plan.id} value={plan.id}>
                    {plan.pricedByCourts ? `${plan.name} · según canchas` : `${plan.name} · ${formatCop(plan.monthlyPrice)}`}
                  </option>
                ))}
              </Select>
              {subscription?.trialEndsAt && (
                <p className="mt-1 text-sm text-fg-2" data-testid="trial-days">
                  Prueba gratuita de 15 días ·{' '}
                  {subscription.trialExpired
                    ? 'vencida'
                    : `día ${Math.min(15, Math.max(1, 15 - (subscription.trialDaysLeft ?? 0) + 1))} de 15 (quedan ${subscription.trialDaysLeft ?? 0})`}
                </p>
              )}
              {!subscription?.trialEndsAt && subscription?.plan.name !== 'Prueba' && (
              <div className="mt-1 flex items-center gap-2">
                <Select
                  aria-label="Meses contratados"
                  className="h-8 w-32"
                  value={months}
                  disabled={busy}
                  onChange={(e) => setMonths(Number(e.target.value))}
                >
                  {monthOptions.map((m) => (
                    <option key={m} value={m}>
                      {m === 1 ? '1 mes' : `${m} meses`}
                    </option>
                  ))}
                </Select>
                {subscription && !subscription.trialEndsAt && (
                  <Button size="sm" disabled={busy} onClick={() => update({ months })}>
                    Renovar
                  </Button>
                )}
              </div>
              )}
              <button
                type="button"
                className="mt-1 text-xs text-fg-3 underline underline-offset-2 hover:text-fg-2"
                onClick={() => setMode('custom')}
              >
                Plan personalizado
              </button>
            </>
          )}
        </Detail>
        {subscription?.plan.pricedByCourts && currentPlan && (
          <Detail label="Canchas contratadas">
            <Select
              aria-label={`Canchas contratadas de ${client.name}`}
              className="mt-1 h-9"
              value={subscription.plan.courtLimit}
              disabled={busy}
              onChange={(e) => update({ courts: Number(e.target.value) })}
            >
              {currentPlan.courtPrices.map((row) => (
                <option key={row.courts} value={row.courts}>
                  {row.courts} · {formatCop(row.monthlyPrice)}/mes
                </option>
              ))}
            </Select>
          </Detail>
        )}
        <Detail label="Canchas en uso">
          <span className="tabular">
            {activeCourts}
            {subscription && ` de ${subscription.plan.courtLimit}`}
          </span>
        </Detail>
        <Detail label="Total a pagar">
          {subscription ? (
            <>
              <span className="tabular">{formatCop(subscription.totalMonthlyPrice)}/mes</span>
              {(subscription.salesModulePrice > 0 || subscription.discountAmount > 0) && (
                <span className="tabular block text-xs text-fg-3">
                  Plan {formatCop(subscription.plan.monthlyPrice)}
                  {subscription.salesModulePrice > 0 && ` + Ventas ${formatCop(subscription.salesModulePrice)}`}
                  {subscription.discountAmount > 0 && ` − Descuento ${formatCop(subscription.discountAmount)}`}
                </span>
              )}
              {subscription.discountAmount > 0 && (
                <span className="block text-xs text-fg-3">
                  {subscription.discountType === 'PERCENT'
                    ? `${subscription.discountValue}% de descuento`
                    : 'Descuento fijo'}
                  {subscription.discountReason && ` · ${subscription.discountReason}`}
                </span>
              )}
              {subscription.plan.monthlyPrice > 0 && (
                <DiscountEditor
                  key={`${subscription.discountType}-${subscription.discountValue}-${subscription.discountReason}`}
                  discountType={subscription.discountType}
                  discountValue={subscription.discountValue}
                  discountReason={subscription.discountReason}
                  busy={busy}
                  onSave={(discountType, discountValue, discountReason) =>
                    update({ discountType, discountValue, discountReason })
                  }
                  onClear={() => update({ discountType: null })}
                />
              )}
            </>
          ) : (
            '—'
          )}
        </Detail>
        <Detail label="Suscrito desde">
          {subscription ? formatDate(subscription.since) : '—'}
        </Detail>
        <Detail label="Próximo pago">
          {subscription ? (
            <>
              {formatDate(subscription.nextPayment)}
              <span className="block text-xs text-fg-3">
                {subscription.trialEndsAt
                  ? 'Fin de la prueba gratuita'
                  : subscription.planExpired
                    ? 'Plan vencido: solo consulta hasta renovar'
                    : subscription.inGrace
                      ? `Vencido: en gracia hasta el ${formatDate(subscription.graceEndsAt ?? subscription.nextPayment)}`
                      : subscription.months
                        ? `Vence · ${subscription.months} mes(es) contratados`
                        : subscription.autoBilling
                    ? 'Cobro automático'
                    : 'Cobro manual'}
              </span>
            </>
          ) : (
            '—'
          )}
        </Detail>
      </dl>
    </Card>
  );
}

function CustomPlanFields({
  initialCourtLimit,
  initialMonthlyPrice,
  busy,
  onCancel,
  onSwitchToCatalog,
  onSave,
}: {
  initialCourtLimit: number;
  initialMonthlyPrice: number;
  busy: boolean;
  /** Solo al crear uno nuevo: para volver al <Select> sin guardar. */
  onCancel?: () => void;
  /** Solo si ya es personalizado: para reasignar un plan del catálogo. */
  onSwitchToCatalog?: () => void;
  onSave: (courtLimit: number, monthlyPrice: number) => void;
}) {
  const [courtLimit, setCourtLimit] = useState(String(initialCourtLimit));
  const [monthlyPrice, setMonthlyPrice] = useState(String(initialMonthlyPrice));

  return (
    <div className="mt-1 flex flex-col gap-2">
      <div className="flex gap-2">
        <Input
          aria-label="Canchas contratadas"
          type="number"
          min={1}
          max={500}
          inputMode="numeric"
          className="h-9 w-20"
          value={courtLimit}
          onChange={(e) => setCourtLimit(e.target.value)}
        />
        <Input
          aria-label="Valor mensual total (COP)"
          type="number"
          min={0}
          step={1000}
          inputMode="numeric"
          className="h-9 flex-1"
          value={monthlyPrice}
          onChange={(e) => setMonthlyPrice(e.target.value)}
        />
        <Button
          size="sm"
          disabled={busy || !courtLimit || !monthlyPrice}
          onClick={() => onSave(Number(courtLimit), Number(monthlyPrice))}
        >
          Guardar
        </Button>
      </div>
      <button
        type="button"
        className="self-start text-xs text-fg-3 underline underline-offset-2 hover:text-fg-2"
        onClick={onCancel ?? onSwitchToCatalog}
      >
        {onCancel ? 'Cancelar' : 'Cambiar a un plan del catálogo'}
      </button>
    </div>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-semibold uppercase tracking-wide text-fg-3">{label}</dt>
      <dd className="mt-1 text-sm text-fg">{children}</dd>
    </div>
  );
}

/** Ajusta el descuento sobre el total mensual: porcentaje o valor fijo, con motivo opcional. */
function DiscountEditor({
  discountType,
  discountValue,
  discountReason,
  busy,
  onSave,
  onClear,
}: {
  discountType: 'PERCENT' | 'AMOUNT' | null;
  discountValue: number | null;
  discountReason: string | null;
  busy: boolean;
  onSave: (type: 'PERCENT' | 'AMOUNT', value: number, reason: string | null) => void;
  onClear: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<'PERCENT' | 'AMOUNT'>(discountType ?? 'PERCENT');
  const [value, setValue] = useState(discountValue ? String(discountValue) : '');
  const [reason, setReason] = useState(discountReason ?? '');

  if (!open) {
    return (
      <button
        type="button"
        className="mt-1 block text-xs text-fg-3 underline underline-offset-2 hover:text-fg-2"
        onClick={() => setOpen(true)}
      >
        {discountType ? 'Cambiar descuento' : 'Agregar descuento'}
      </button>
    );
  }

  const number = Number(value);
  const valid = Number.isInteger(number) && number > 0 && (type === 'AMOUNT' || number <= 100);

  return (
    <div className="mt-2 flex flex-col gap-2">
      <div className="flex gap-2">
        <Select
          aria-label="Tipo de descuento"
          className="h-8 w-24"
          value={type}
          disabled={busy}
          onChange={(e) => setType(e.target.value as 'PERCENT' | 'AMOUNT')}
        >
          <option value="PERCENT">%</option>
          <option value="AMOUNT">COP</option>
        </Select>
        <Input
          aria-label={type === 'PERCENT' ? 'Porcentaje de descuento' : 'Descuento en pesos al mes'}
          type="number"
          min={1}
          max={type === 'PERCENT' ? 100 : undefined}
          inputMode="numeric"
          className="h-8 w-32"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </div>
      <Input
        aria-label="Motivo del descuento"
        placeholder="Motivo (opcional)"
        maxLength={120}
        className="h-8"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      <div className="flex gap-2">
        <Button size="sm" disabled={busy || !valid} onClick={() => onSave(type, number, reason.trim() || null)}>
          Guardar
        </Button>
        {discountType && (
          <Button size="sm" disabled={busy} onClick={onClear}>
            Quitar
          </Button>
        )}
        <Button size="sm" disabled={busy} onClick={() => setOpen(false)}>
          Cancelar
        </Button>
      </div>
    </div>
  );
}
