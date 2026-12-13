import { useState } from 'react';
import { api, errorMessage } from '../lib/api';
import { useToast } from '../lib/toast';
import { ExternalLinkIcon } from './icons';
import { Button } from './ui';

interface SupportAccess {
  url: string;
  expiresAt: string;
}

/**
 * «Entrar como negocio»: pide un acceso de soporte (30 minutos, sin
 * contraseña) y abre la app del negocio ya con su sesión. Queda en Auditoría.
 */
export function ClientSupportAccess({ clientId }: { clientId: string }) {
  const notify = useToast();
  const [busy, setBusy] = useState(false);

  async function enter() {
    // La pestaña se abre ya, dentro del clic: si se abriera después de la
    // petición, el navegador la bloquearía como ventana emergente.
    const tab = window.open('about:blank', '_blank');
    setBusy(true);
    try {
      const access = await api<SupportAccess>(`/admin/clients/${clientId}/support-access`, { method: 'POST' });
      if (tab) {
        tab.opener = null;
        tab.location.href = access.url;
      } else {
        window.location.href = access.url;
      }
      const until = new Date(access.expiresAt).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' });
      notify(`Acceso de soporte abierto. Vence a las ${until}.`);
    } catch (error) {
      tab?.close();
      notify(errorMessage(error), 'danger');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-5 py-4">
      <div>
        <h2 className="text-base font-semibold text-fg">Entrar como negocio</h2>
        <p className="mt-0.5 text-sm text-fg-3">
          Abre la app del negocio con su sesión, sin pedirle la contraseña. Dura 30 minutos, puedes ver y modificar
          sus datos, y queda registrado en Auditoría.
        </p>
      </div>
      <Button variant="primary" disabled={busy} onClick={() => void enter()}>
        <ExternalLinkIcon width={14} height={14} /> {busy ? 'Abriendo…' : 'Entrar como negocio'}
      </Button>
    </section>
  );
}
