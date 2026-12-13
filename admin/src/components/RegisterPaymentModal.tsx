import { useState } from 'react';
import { api, errorMessage } from '../lib/api';
import { PAYMENT_METHOD_LABELS, type PaymentMethod } from '../lib/billing-types';
import { formatCop, todayInBogota } from '../lib/format';
import { useToast } from '../lib/toast';
import type { Plan } from '../lib/types';
import { useApi } from '../lib/useApi';
import { Button, Field, Input, Modal, Select } from './ui';

export interface PaymentTarget {
  businessId: string;
  businessName: string;
  /** Plan de pago vigente; null si está en prueba o sin plan (debe elegir uno). */
  currentPlan: string | null;
  /** Lo que paga al mes con módulos y descuento (0 si aún no tiene plan de pago). */
  monthlyTotal: number;
}

const MONTH_OPTIONS = [1, 2, 3, 6, 12, 24];

/** Registra un pago de suscripción; al guardarlo el plan se renueva por los meses pagados. */
export function RegisterPaymentModal({
  target,
  onClose,
  onSaved,
}: {
  target: PaymentTarget | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  return (
    <Modal
      open={target !== null}
      title="Registrar pago"
      description={target?.businessName}
      onClose={onClose}
    >
      {target && <PaymentForm key={target.businessId} target={target} onClose={onClose} onSaved={onSaved} />}
    </Modal>
  );
}

function PaymentForm({
  target,
  onClose,
  onSaved,
}: {
  target: PaymentTarget;
  onClose: () => void;
  onSaved: () => void;
}) {
  const notify = useToast();
  const needsPlan = target.currentPlan === null;
  const plans = useApi<Plan[]>(needsPlan ? '/admin/plans' : null);
  const catalog = (plans.data ?? []).filter((p) => !p.isCustom && p.monthlyPrice > 0);

  const [planId, setPlanId] = useState('');
  const [courts, setCourts] = useState('1');
  const [months, setMonths] = useState(1);
  const [amount, setAmount] = useState(target.monthlyTotal > 0 ? String(target.monthlyTotal) : '');
  const [amountTouched, setAmountTouched] = useState(false);
  const [method, setMethod] = useState<PaymentMethod>('TRANSFERENCIA');
  const [account, setAccount] = useState('');
  const [reference, setReference] = useState('');
  const [paidAt, setPaidAt] = useState(todayInBogota());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const plan = catalog.find((p) => p.id === planId);
  const isCash = method === 'EFECTIVO';

  // Mientras no toque el valor, se sugiere el total mensual × meses.
  function suggest(nextMonths: number, nextPlan?: Plan) {
    if (amountTouched) return;
    const monthly = nextPlan
      ? nextPlan.pricedByCourts
        ? (nextPlan.courtPrices[Number(courts) - 1]?.monthlyPrice ?? nextPlan.monthlyPrice)
        : nextPlan.monthlyPrice
      : target.monthlyTotal;
    setAmount(monthly > 0 ? String(monthly * nextMonths) : '');
  }

  const amountNumber = Number(amount);
  const valid =
    amount !== '' &&
    Number.isInteger(amountNumber) &&
    amountNumber >= 0 &&
    (!needsPlan || !!planId) &&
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
            ...(plan?.pricedByCourts && { courts: Number(courts) }),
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
      {needsPlan ? (
        <>
          <Field label="Plan que paga" hint="Está en prueba o sin plan: el pago lo pasa a este plan de pago.">
            {(id) => (
              <Select
                id={id}
                value={planId}
                disabled={busy || plans.loading}
                onChange={(e) => {
                  setPlanId(e.target.value);
                  suggest(months, catalog.find((p) => p.id === e.target.value));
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
            <Field label="Canchas contratadas">
              {(id) => (
                <Input
                  id={id}
                  type="number"
                  min={1}
                  max={plan.courtPrices.length || 20}
                  value={courts}
                  onChange={(e) => setCourts(e.target.value)}
                />
              )}
            </Field>
          )}
        </>
      ) : (
        <p className="rounded-lg bg-surface-2 px-3 py-2 text-sm text-fg-2">
          Plan actual: <strong className="text-fg">{target.currentPlan}</strong>. Se renueva desde su
          vencimiento si sigue vigente, o desde hoy si ya venció.
        </p>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Field label="Meses pagados">
          {(id) => (
            <Select
              id={id}
              value={months}
              disabled={busy}
              onChange={(e) => {
                const next = Number(e.target.value);
                setMonths(next);
                suggest(next, plan);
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
        <Field label="Valor pagado (COP)">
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
      </div>

      <div className="grid grid-cols-2 gap-3">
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
        <Field label="Fecha del pago">
          {(id) => (
            <Input id={id} type="date" max={todayInBogota()} value={paidAt} disabled={busy} onChange={(e) => setPaidAt(e.target.value)} />
          )}
        </Field>
      </div>

      {!isCash && (
        <>
          <Field label="Cuenta que recibió el pago" hint="Ej. Bancolombia ahorros 1234, Nequi 300…, llave Bre-B.">
            {(id) => (
              <Input id={id} maxLength={120} value={account} disabled={busy} onChange={(e) => setAccount(e.target.value)} />
            )}
          </Field>
          <Field label="Referencia o comprobante">
            {(id) => (
              <Input id={id} maxLength={120} value={reference} disabled={busy} onChange={(e) => setReference(e.target.value)} />
            )}
          </Field>
        </>
      )}

      <Field label="Nota (opcional)">
        {(id) => <Input id={id} maxLength={300} value={note} disabled={busy} onChange={(e) => setNote(e.target.value)} />}
      </Field>

      <div className="flex justify-end gap-2 pt-1">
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
