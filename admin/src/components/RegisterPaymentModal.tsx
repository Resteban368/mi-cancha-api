import { useEffect, useState } from 'react';
import { api, errorMessage } from '../lib/api';
import { PAYMENT_METHOD_LABELS, type PaymentMethod, type PaymentQuote } from '../lib/billing-types';
import { formatCop, todayInBogota } from '../lib/format';
import { useToast } from '../lib/toast';
import type { Client, Plan } from '../lib/types';
import { useApi, useDebounced } from '../lib/useApi';
import { PaymentBreakdown } from './PaymentBreakdown';
import { Button, Field, Input, Modal, Select, Skeleton } from './ui';

export interface PaymentTarget {
  businessId: string;
  businessName: string;
}

const MONTH_OPTIONS = [1, 2, 3, 6, 12, 24];

/**
 * Registra un pago de suscripción; al guardarlo el plan se renueva por los meses pagados.
 * Con `'pick'` primero se elige el cliente; con un cliente ya elegido va directo al cobro.
 */
export function RegisterPaymentModal({
  target,
  onClose,
  onSaved,
}: {
  target: PaymentTarget | 'pick' | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  return (
    <Modal
      open={target !== null}
      title="Registrar pago"
      description={target && target !== 'pick' ? target.businessName : 'Elige el cliente que pagó'}
      size="lg"
      onClose={onClose}
    >
      {target && (
        <PaymentFlow
          key={target === 'pick' ? 'pick' : target.businessId}
          initial={target}
          onClose={onClose}
          onSaved={onSaved}
        />
      )}
    </Modal>
  );
}

function PaymentFlow({
  initial,
  onClose,
  onSaved,
}: {
  initial: PaymentTarget | 'pick';
  onClose: () => void;
  onSaved: () => void;
}) {
  const [chosen, setChosen] = useState<PaymentTarget | null>(initial === 'pick' ? null : initial);
  if (!chosen) return <ClientPicker onPick={setChosen} onCancel={onClose} />;
  return (
    <PaymentForm
      key={chosen.businessId}
      target={chosen}
      onBack={initial === 'pick' ? () => setChosen(null) : undefined}
      onClose={onClose}
      onSaved={onSaved}
    />
  );
}

/** Busca el cliente por nombre del negocio o del responsable. */
function ClientPicker({ onPick, onCancel }: { onPick: (target: PaymentTarget) => void; onCancel: () => void }) {
  const [search, setSearch] = useState('');
  const debounced = useDebounced(search, 300);
  const params = new URLSearchParams({ pageSize: '8' });
  if (debounced.trim()) params.set('search', debounced.trim());
  const clients = useApi<{ items: Client[] }>(`/admin/clients?${params}`);

  return (
    <div className="flex flex-col gap-3">
      <Input
        aria-label="Buscar cliente"
        placeholder="Buscar por nombre del negocio o responsable"
        autoFocus
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {!clients.data ? (
        <Skeleton className="h-24" />
      ) : clients.data.items.length === 0 ? (
        <p className="rounded-lg bg-surface-2 px-3 py-4 text-center text-sm text-fg-2">No hay clientes con ese nombre.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {clients.data.items.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => onPick({ businessId: c.id, businessName: c.name })}
                className="flex w-full items-center justify-between gap-3 rounded-lg border border-border px-3 py-2 text-left transition hover:bg-surface-2"
              >
                <span>
                  <span className="block text-sm font-medium text-fg">{c.name}</span>
                  <span className="block text-xs text-fg-3">{c.owner.fullName}</span>
                </span>
                <span className="text-xs text-fg-2">{c.plan?.name ?? 'Sin plan'}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex justify-end pt-1">
        <Button onClick={onCancel}>Cancelar</Button>
      </div>
    </div>
  );
}

function PaymentForm({
  target,
  onBack,
  onClose,
  onSaved,
}: {
  target: PaymentTarget;
  onBack?: () => void;
  onClose: () => void;
  onSaved: () => void;
}) {
  const notify = useToast();
  const [planId, setPlanId] = useState('');
  const [courts, setCourts] = useState('');
  const [months, setMonths] = useState(1);
  const [amount, setAmount] = useState('');
  const [amountTouched, setAmountTouched] = useState(false);
  const [method, setMethod] = useState<PaymentMethod>('TRANSFERENCIA');
  const [account, setAccount] = useState('');
  const [reference, setReference] = useState('');
  const [paidAt, setPaidAt] = useState(todayInBogota());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  // Lo que toca cobrar según el plan, las canchas y los meses elegidos.
  const quoteParams = new URLSearchParams({ months: String(months) });
  if (planId) quoteParams.set('planId', planId);
  if (courts) quoteParams.set('courts', courts);
  const quote = useApi<PaymentQuote>(`/admin/clients/${target.businessId}/payment-quote?${quoteParams}`);
  const q = quote.data;
  const needsPlan = q?.needsPlan ?? false;

  const plans = useApi<Plan[]>(needsPlan ? '/admin/plans' : null);
  const catalog = (plans.data ?? []).filter((p) => !p.isCustom && p.name !== 'Prueba');
  const plan = catalog.find((p) => p.id === planId);

  // Mientras no toque el valor, se propone lo que toca pagar.
  useEffect(() => {
    if (!amountTouched && q) setAmount(q.totalDue > 0 ? String(q.totalDue) : '');
  }, [q, amountTouched]);

  const isCash = method === 'EFECTIVO';
  const amountNumber = Number(amount);
  const ready = !!q && !quote.loading && (!needsPlan || (!!planId && q.totalDue > 0));
  const valid =
    ready &&
    amount !== '' &&
    Number.isInteger(amountNumber) &&
    amountNumber >= 0 &&
    (isCash || (account.trim() !== '' && reference.trim() !== ''));

  async function save() {
    setBusy(true);
    try {
      await api(`/admin/clients/${target.businessId}/payments`, {
        method: 'POST',
        body: {
          amount: amountNumber,
          method,
          account: account.trim() || undefined,
          reference: reference.trim() || undefined,
          paidAt,
          months,
          note: note.trim() || undefined,
          ...(needsPlan && {
            planId,
            ...(plan?.pricedByCourts && (courts || q?.courts) && { courts: Number(courts || q?.courts) }),
          }),
        },
      });
      notify(`Pago de ${target.businessName} registrado: plan renovado por ${months} mes(es)`);
      onSaved();
      onClose();
    } catch (e) {
      notify(errorMessage(e), 'danger');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {quote.error && <p className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{quote.error}</p>}

      {needsPlan && (
        <>
          <Field label="Plan que paga" hint="Está en prueba o sin plan: el pago lo pasa a este plan de pago.">
            {(id) => (
              <Select
                id={id}
                value={planId}
                disabled={busy || plans.loading}
                onChange={(e) => {
                  setPlanId(e.target.value);
                  setCourts('');
                  setAmountTouched(false);
                }}
              >
                <option value="">Elige un plan…</option>
                {catalog.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.pricedByCourts ? `${p.name} · según canchas` : `${p.name} · ${formatCop(p.monthlyPrice)}/mes`}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {plan?.pricedByCourts && (
            <Field label="Canchas contratadas" hint={q ? `Tiene ${q.activeCourts} activa(s).` : undefined}>
              {(id) => (
                <Input
                  id={id}
                  type="number"
                  min={1}
                  max={plan.courtPrices.length || 20}
                  value={courts || String(q?.courts ?? '')}
                  onChange={(e) => {
                    setCourts(e.target.value);
                    setAmountTouched(false);
                  }}
                />
              )}
            </Field>
          )}
        </>
      )}

      <Field label="Meses que paga">
        {(id) => (
          <Select
            id={id}
            value={months}
            disabled={busy}
            onChange={(e) => {
              setMonths(Number(e.target.value));
              setAmountTouched(false);
            }}
          >
            {MONTH_OPTIONS.map((m) => (
              <option key={m} value={m}>
                {m === 1 ? '1 mes' : `${m} meses`}
              </option>
            ))}
          </Select>
        )}
      </Field>

      {!q ? (
        <Skeleton className="h-40" />
      ) : needsPlan && (!planId || q.totalDue === 0) ? (
        <p className="rounded-lg bg-surface-2 px-3 py-2 text-sm text-fg-2">Elige el plan para ver cuánto corresponde cobrar.</p>
      ) : (
        <PaymentBreakdown data={{ ...q, paid: amount === '' ? undefined : amountNumber }} />
      )}

      <div className="grid grid-cols-2 gap-3">
        <Field label="Valor pagado (COP)" hint={q && q.totalDue > 0 ? `Lo que toca: ${formatCop(q.totalDue)}` : undefined}>
          {(id) => (
            <Input
              id={id}
              type="number"
              min={0}
              step={1000}
              inputMode="numeric"
              value={amount}
              disabled={busy}
              onChange={(e) => {
                setAmountTouched(true);
                setAmount(e.target.value);
              }}
            />
          )}
        </Field>
        <Field label="Fecha del pago">
          {(id) => (
            <Input id={id} type="date" max={todayInBogota()} value={paidAt} disabled={busy} onChange={(e) => setPaidAt(e.target.value)} />
          )}
        </Field>
      </div>

      <Field label="Método de pago">
        {(id) => (
          <Select id={id} value={method} disabled={busy} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
            {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((m) => (
              <option key={m} value={m}>
                {PAYMENT_METHOD_LABELS[m]}
              </option>
            ))}
          </Select>
        )}
      </Field>

      {!isCash && (
        <div className="grid grid-cols-2 gap-3">
          <Field label="Cuenta que recibió el pago" hint="Ej. Bancolombia ahorros 1234, Nequi 300…">
            {(id) => <Input id={id} maxLength={120} value={account} disabled={busy} onChange={(e) => setAccount(e.target.value)} />}
          </Field>
          <Field label="Referencia o comprobante">
            {(id) => <Input id={id} maxLength={120} value={reference} disabled={busy} onChange={(e) => setReference(e.target.value)} />}
          </Field>
        </div>
      )}

      <Field label="Nota (opcional)">
        {(id) => <Input id={id} maxLength={300} value={note} disabled={busy} onChange={(e) => setNote(e.target.value)} />}
      </Field>

      <div className="flex justify-end gap-2 pt-1">
        {onBack && (
          <Button onClick={onBack} disabled={busy}>
            Cambiar cliente
          </Button>
        )}
        <Button onClick={onClose} disabled={busy}>
          Cancelar
        </Button>
        <Button variant="primary" loading={busy} disabled={!valid} onClick={save}>
          Registrar pago y renovar
        </Button>
      </div>
    </div>
  );
}
