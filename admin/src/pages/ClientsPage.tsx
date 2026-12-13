import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { ChevronRightIcon, PlusIcon, SearchIcon } from '../components/icons';
import { GeneralBookingLink } from '../components/GeneralBookingLink';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  Field,
  Input,
  Modal,
  PageHeader,
  Pagination,
  Select,
  Skeleton,
  Switch,
  Table,
  Td,
  Th,
  TrialBadge,
} from '../components/ui';
import { useToast } from '../lib/toast';
import { api, errorMessage } from '../lib/api';
import { CityPicker } from '../components/CityPicker';
import { formatCop, formatDate } from '../lib/format';
import type { Client, Page, Plan } from '../lib/types';
import { useApi, useDebounced } from '../lib/useApi';

const PAGE_SIZE = 20;

export function ClientsPage() {
  const notify = useToast();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const debouncedSearch = useDebounced(search.trim());

  const query = new URLSearchParams({
    page: String(page),
    pageSize: String(PAGE_SIZE),
  });
  if (debouncedSearch) query.set('search', debouncedSearch);
  const clients = useApi<Page<Client>>(`/admin/clients?${query}`);
  const plans = useApi<Plan[]>('/admin/plans');

  async function updateSubscription(
    client: Client,
    body: { planId?: string; isActive?: boolean },
  ) {
    setBusyId(client.id);
    try {
      await api(`/admin/clients/${client.id}/subscription`, {
        method: 'PATCH',
        body,
      });
      notify(
        body.isActive === undefined
          ? `Plan de ${client.name} actualizado`
          : `${client.name} ${body.isActive ? 'reactivado' : 'suspendido'}`,
      );
      clients.reload();
    } catch (e) {
      notify(errorMessage(e), 'danger');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <PageHeader
        title="Clientes"
        description="Negocios que usan Mi Cancha, su plan y su estado."
        actions={
          <Button variant="primary" onClick={() => setCreating(true)}>
            <PlusIcon /> Nuevo cliente
          </Button>
        }
      />

      <div className="mb-6">
        <GeneralBookingLink />
      </div>

      <Card>
        <div className="border-b border-border p-4">
          <label className="relative block max-w-sm">
            <span className="sr-only">Buscar clientes</span>
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-3">
              <SearchIcon />
            </span>
            <Input
              className="pl-9"
              placeholder="Buscar por negocio, responsable, email…"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </label>
        </div>

        {clients.error && (
          <div className="p-4">
            <ErrorBanner message={clients.error} onRetry={clients.reload} />
          </div>
        )}

        {clients.loading && !clients.data ? (
          <div className="flex flex-col gap-2 p-4">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : clients.data && clients.data.items.length === 0 ? (
          <EmptyState
            title={debouncedSearch ? 'Sin resultados' : 'Aún no hay clientes'}
          >
            {debouncedSearch
              ? `Ningún cliente coincide con “${debouncedSearch}”.`
              : 'Crea el primero con “Nuevo cliente”.'}
          </EmptyState>
        ) : (
          clients.data && (
            <>
              <Table>
                <thead>
                  <tr>
                    <Th>Negocio</Th>
                    <Th>Responsable</Th>
                    <Th>Plan</Th>
                    <Th align="right">Total/mes</Th>
                    <Th align="right">Canchas</Th>
                    <Th>Estado</Th>
                    <Th>Alta</Th>
                    <Th>
                      <span className="sr-only">Ver ficha</span>
                    </Th>
                  </tr>
                </thead>
                <tbody>
                  {clients.data.items.map((client) => (
                    <tr key={client.id}>
                      <Td>
                        <Link
                          to={client.id}
                          className="font-medium hover:text-accent-text hover:underline"
                        >
                          {client.name}
                        </Link>
                        <p className="text-xs text-fg-3">
                          {client.city
                            ? `${client.city.name}, ${client.city.department.name}`
                            : 'Sin ciudad'}{' '}
                          · {client.neighborhood}
                        </p>
                      </Td>
                      <Td>
                        <p>{client.owner.fullName}</p>
                        <p className="text-xs text-fg-3">
                          {[client.owner.email, client.owner.phone]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </Td>
                      <Td>
                        <Select
                          aria-label={`Plan de ${client.name}`}
                          className="h-9 min-w-48"
                          value={client.plan?.id ?? ''}
                          disabled={busyId === client.id || !plans.data}
                          onChange={(e) =>
                            updateSubscription(client, {
                              planId: e.target.value,
                            })
                          }
                        >
                          {!client.plan && <option value="">Sin plan</option>}
                          {plans.data?.map((plan) => (
                            <option key={plan.id} value={plan.id}>
                              {plan.pricedByCourts &&
                              client.plan?.id === plan.id
                                ? `${plan.name} · ${client.plan.courtLimit} cancha(s) · ${formatCop(client.plan.monthlyPrice)}`
                                : plan.pricedByCourts
                                  ? `${plan.name} · según canchas`
                                  : `${plan.name} · ${formatCop(plan.monthlyPrice)}`}
                            </option>
                          ))}
                        </Select>
                      </Td>
                      <Td align="right" className="tabular">
                        {client.plan
                          ? formatCop(client.totalMonthlyPrice)
                          : '—'}
                      </Td>
                      <Td align="right" className="tabular">
                        {client.activeCourts}
                      </Td>
                      <Td>
                        <div className="flex items-center gap-2">
                          <Switch
                            checked={client.subscriptionActive}
                            disabled={busyId === client.id || !client.plan}
                            label={
                              client.subscriptionActive
                                ? 'Suspender cliente'
                                : 'Reactivar cliente'
                            }
                            onChange={(isActive) =>
                              updateSubscription(client, { isActive })
                            }
                          />
                          {client.trialEndsAt && client.subscriptionActive ? (
                            <TrialBadge trial={client} />
                          ) : (
                            <Badge
                              tone={
                                client.subscriptionActive ? 'success' : 'warn'
                              }
                            >
                              {client.subscriptionActive
                                ? 'Activo'
                                : 'Suspendido'}
                            </Badge>
                          )}
                        </div>
                      </Td>
                      <Td className="whitespace-nowrap text-fg-2">
                        {formatDate(client.createdAt)}
                      </Td>
                      <Td align="right">
                        <Link
                          to={client.id}
                          aria-label={`Ver ficha de ${client.name}`}
                          className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 text-sm font-medium text-accent-text hover:bg-accent-soft"
                        >
                          Ver ficha <ChevronRightIcon width={16} height={16} />
                        </Link>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <Pagination
                page={clients.data.page}
                pageSize={clients.data.pageSize}
                total={clients.data.total}
                onChange={setPage}
              />
            </>
          )
        )}
      </Card>

      <CreateClientModal
        open={creating}
        plans={plans.data ?? []}
        onClose={() => setCreating(false)}
        onCreated={(client) => {
          setCreating(false);
          notify(
            `Cliente ${client.name} creado. Comparte el email y la contraseña con el negocio.`,
          );
          setSearch('');
          setPage(1);
          clients.reload();
        }}
      />
    </>
  );
}

const EMPTY_FORM = {
  fullName: '',
  email: '',
  password: '',
  phone: '',
  businessName: '',
  address: '',
  neighborhood: '',
  cityId: '',
  planId: '',
  courts: '1',
};

function generatePassword(): string {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const alphabet = letters + digits;
  const bytes = crypto.getRandomValues(new Uint32Array(12));
  const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length]);
  // El backend exige letras y números: los primeros dos se fuerzan para garantizarlo.
  chars[0] = letters[bytes[0] % letters.length];
  chars[1] = digits[bytes[1] % digits.length];
  return chars.join('');
}

function CreateClientModal({
  open,
  plans,
  onClose,
  onCreated,
}: {
  open: boolean;
  plans: Plan[];
  onClose: () => void;
  onCreated: (client: Client) => void;
}) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [customPlan, setCustomPlan] = useState(false);
  const [customCourtLimit, setCustomCourtLimit] = useState('1');
  const [customMonthlyPrice, setCustomMonthlyPrice] = useState('0');
  // Los planes a medida de otros negocios no se ofrecen aquí.
  const catalogPlans = plans.filter((plan) => !plan.isCustom);
  const set = (key: keyof typeof EMPTY_FORM) => (value: string) =>
    setForm((f) => ({ ...f, [key]: value }));
  const selectedPlan =
    catalogPlans.find((plan) => plan.id === form.planId) ?? catalogPlans[0];

  function close() {
    setForm(EMPTY_FORM);
    setCustomPlan(false);
    setCustomCourtLimit('1');
    setCustomMonthlyPrice('0');
    setError(undefined);
    onClose();
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(undefined);
    try {
      let planId = form.planId || catalogPlans[0]?.id;
      if (customPlan) {
        const plan = await api<Plan>('/admin/plans', {
          method: 'POST',
          body: {
            name: `Personalizado: ${form.businessName.trim()} #${Date.now().toString(36)}`,
            monthlyPrice: Number(customMonthlyPrice),
            courtLimit: Number(customCourtLimit),
            benefits: [],
            isCustom: true,
          },
        });
        planId = plan.id;
      }
      const client = await api<Client>('/admin/clients', {
        method: 'POST',
        body: {
          ...form,
          email: form.email.trim(),
          phone: form.phone.trim() || undefined,
          planId,
          courts:
            !customPlan && selectedPlan?.pricedByCourts
              ? Number(form.courts)
              : undefined,
        },
      });
      setForm(EMPTY_FORM);
      setCustomPlan(false);
      onCreated(client);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={close}
      size="lg"
      title="Nuevo cliente"
      description="Crea el usuario del negocio, su negocio y le asigna un plan."
      footer={
        <>
          <Button onClick={close}>Cancelar</Button>
          <Button
            type="submit"
            form="create-client"
            variant="primary"
            loading={saving}
          >
            Crear cliente
          </Button>
        </>
      }
    >
      <form
        id="create-client"
        onSubmit={onSubmit}
        className="flex flex-col gap-5"
      >
        {error && <ErrorBanner message={error} />}
        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="mb-3 text-xs font-semibold uppercase tracking-wide text-fg-3">
            Usuario del negocio
          </legend>
          <Field label="Nombre completo">
            {(id) => (
              <Input
                id={id}
                required
                minLength={2}
                value={form.fullName}
                onChange={(e) => set('fullName')(e.target.value)}
              />
            )}
          </Field>
          <Field label="Teléfono" hint="Opcional">
            {(id) => (
              <Input
                id={id}
                type="tel"
                value={form.phone}
                onChange={(e) => set('phone')(e.target.value)}
              />
            )}
          </Field>
          <Field label="Email">
            {(id) => (
              <Input
                id={id}
                type="email"
                required
                autoComplete="off"
                value={form.email}
                onChange={(e) => set('email')(e.target.value)}
              />
            )}
          </Field>
          <Field
            label="Contraseña inicial"
            hint="Mínimo 8 caracteres, con letras y números"
          >
            {(id) => (
              <div className="flex gap-2">
                <Input
                  id={id}
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={form.password}
                  onChange={(e) => set('password')(e.target.value)}
                />
                <Button
                  size="md"
                  onClick={() => set('password')(generatePassword())}
                >
                  Generar
                </Button>
              </div>
            )}
          </Field>
        </fieldset>
        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="mb-3 text-xs font-semibold uppercase tracking-wide text-fg-3">
            Negocio
          </legend>
          <Field label="Nombre del negocio">
            {(id) => (
              <Input
                id={id}
                required
                minLength={2}
                value={form.businessName}
                onChange={(e) => set('businessName')(e.target.value)}
              />
            )}
          </Field>
          {customPlan ? (
            <>
              <Field label="Canchas contratadas">
                {(id) => (
                  <Input
                    id={id}
                    type="number"
                    required
                    min={1}
                    max={500}
                    inputMode="numeric"
                    value={customCourtLimit}
                    onChange={(e) => setCustomCourtLimit(e.target.value)}
                  />
                )}
              </Field>
              <Field label="Valor mensual total (COP)">
                {(id) => (
                  <Input
                    id={id}
                    type="number"
                    required
                    min={0}
                    step={1000}
                    inputMode="numeric"
                    value={customMonthlyPrice}
                    onChange={(e) => setCustomMonthlyPrice(e.target.value)}
                  />
                )}
              </Field>
            </>
          ) : (
            <Field label="Plan">
              {(id) => (
                <Select
                  id={id}
                  required
                  value={form.planId || catalogPlans[0]?.id || ''}
                  onChange={(e) => set('planId')(e.target.value)}
                >
                  {catalogPlans.map((plan) => (
                    <option key={plan.id} value={plan.id}>
                      {plan.pricedByCourts
                        ? `${plan.name} · según canchas`
                        : `${plan.name} · ${formatCop(plan.monthlyPrice)}/mes · ${plan.courtLimit} cancha(s)`}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          )}
          {!customPlan && selectedPlan?.pricedByCourts && (
            <Field label="Canchas contratadas">
              {(id) => (
                <Select
                  id={id}
                  required
                  value={form.courts}
                  onChange={(e) => set('courts')(e.target.value)}
                >
                  {selectedPlan.courtPrices.map((row) => (
                    <option key={row.courts} value={row.courts}>
                      {row.courts} cancha(s) · {formatCop(row.monthlyPrice)}/mes
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          )}
          <label className="flex items-center gap-2 text-sm text-fg-2">
            <input
              type="checkbox"
              checked={customPlan}
              onChange={(e) => setCustomPlan(e.target.checked)}
            />
            Plan personalizado (canchas y precio a medida)
          </label>
          <Field label="Dirección">
            {(id) => (
              <Input
                id={id}
                required
                minLength={3}
                value={form.address}
                onChange={(e) => set('address')(e.target.value)}
              />
            )}
          </Field>
          <CityPicker cityId={form.cityId} onChange={set('cityId')} />
          <Field label="Barrio">
            {(id) => (
              <Input
                id={id}
                required
                minLength={2}
                value={form.neighborhood}
                onChange={(e) => set('neighborhood')(e.target.value)}
              />
            )}
          </Field>
        </fieldset>
      </form>
    </Modal>
  );
}
