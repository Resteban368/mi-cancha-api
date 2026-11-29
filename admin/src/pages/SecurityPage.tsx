import { useState, type FormEvent } from 'react';
import {
  Badge,
  Button,
  Card,
  ErrorBanner,
  Field,
  Input,
  PageHeader,
} from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth-context';
import { useToast } from '../lib/toast';
import type { MfaConfirmResponse, MfaSetupResponse } from '../lib/types';

/** Paso del asistente para activar MFA (null = no se está activando). */
type SetupStep = 'qr' | 'recovery' | null;

export function SecurityPage() {
  const { user, refreshUser } = useAuth();
  const notify = useToast();
  const [step, setStep] = useState<SetupStep>(null);
  const [setupData, setSetupData] = useState<MfaSetupResponse>();
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>();
  const [code, setCode] = useState('');
  const [disableCode, setDisableCode] = useState('');
  const [disabling, setDisabling] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function startSetup() {
    setError(undefined);
    setBusy(true);
    try {
      setSetupData(
        await api<MfaSetupResponse>('/auth/mfa/setup', { method: 'POST' }),
      );
      setStep('qr');
    } catch (e) {
      notify(errorMessage(e), 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function confirmSetup(event: FormEvent) {
    event.preventDefault();
    setError(undefined);
    setBusy(true);
    try {
      const result = await api<MfaConfirmResponse>('/auth/mfa/confirm', {
        method: 'POST',
        body: { code: code.trim() },
      });
      setRecoveryCodes(result.recoveryCodes);
      setStep('recovery');
      setCode('');
      await refreshUser();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function finishSetup() {
    setStep(null);
    setSetupData(undefined);
    setRecoveryCodes(undefined);
    notify('MFA activado');
  }

  async function confirmDisable(event: FormEvent) {
    event.preventDefault();
    setError(undefined);
    setBusy(true);
    try {
      await api('/auth/mfa/disable', {
        method: 'POST',
        body: { code: disableCode.trim() },
      });
      setDisabling(false);
      setDisableCode('');
      await refreshUser();
      notify('MFA desactivado');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Seguridad"
        description="Verificación en dos pasos (MFA) para tu cuenta de super admin."
      />
      <Card
        title="Autenticación en dos pasos"
        description="Pide un código del celular (Google Authenticator o similar) además de la contraseña al ingresar."
      >
        <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-5">
          <Badge tone={user?.mfaEnabled ? 'success' : 'neutral'}>
            {user?.mfaEnabled ? 'Activado' : 'Desactivado'}
          </Badge>
          {!user?.mfaEnabled && !step && (
            <Button variant="primary" loading={busy} onClick={startSetup}>
              Activar MFA
            </Button>
          )}
          {user?.mfaEnabled && !disabling && (
            <Button variant="secondary" onClick={() => setDisabling(true)}>
              Desactivar MFA
            </Button>
          )}
        </div>

        {step === 'qr' && setupData && (
          <form
            onSubmit={confirmSetup}
            className="flex flex-col gap-4 border-t border-border px-5 py-5"
          >
            {error && <ErrorBanner message={error} />}
            <p className="text-sm text-fg-2">
              Escanea este código con Google Authenticator (o similar) y escribe
              el código de 6 dígitos que te muestra para confirmar.
            </p>
            <img
              src={setupData.qrCodeDataUrl}
              alt="Código QR de MFA"
              className="h-44 w-44 self-center rounded-lg border border-border bg-white p-2"
            />
            <p className="text-center text-xs text-fg-3">
              ¿No puedes escanear? Ingresa a mano:{' '}
              <code className="rounded bg-surface-2 px-1.5 py-0.5">
                {setupData.secret}
              </code>
            </p>
            <Field label="Código del authenticator">
              {(id) => (
                <Input
                  id={id}
                  autoComplete="one-time-code"
                  autoFocus
                  required
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              )}
            </Field>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setStep(null);
                  setSetupData(undefined);
                  setError(undefined);
                }}
              >
                Cancelar
              </Button>
              <Button type="submit" variant="primary" loading={busy}>
                Confirmar
              </Button>
            </div>
          </form>
        )}

        {step === 'recovery' && recoveryCodes && (
          <div className="flex flex-col gap-4 border-t border-border px-5 py-5">
            <p className="text-sm font-medium text-danger">
              Guarda estos códigos ahora: no vuelven a mostrarse. Cada uno sirve
              para entrar una sola vez si pierdes el celular.
            </p>
            <div className="grid grid-cols-2 gap-2 rounded-lg bg-surface-2 p-4 font-mono text-sm sm:grid-cols-4">
              {recoveryCodes.map((rc) => (
                <span key={rc}>{rc}</span>
              ))}
            </div>
            <Button
              variant="primary"
              className="self-end"
              onClick={finishSetup}
            >
              Ya los guardé
            </Button>
          </div>
        )}

        {disabling && (
          <form
            onSubmit={confirmDisable}
            className="flex flex-col gap-4 border-t border-border px-5 py-5"
          >
            {error && <ErrorBanner message={error} />}
            <Field
              label="Código del authenticator o de recuperación"
              hint="Para confirmar que eres tú"
            >
              {(id) => (
                <Input
                  id={id}
                  autoComplete="one-time-code"
                  autoFocus
                  required
                  value={disableCode}
                  onChange={(e) => setDisableCode(e.target.value)}
                />
              )}
            </Field>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setDisabling(false);
                  setError(undefined);
                }}
              >
                Cancelar
              </Button>
              <Button type="submit" variant="danger" loading={busy}>
                Desactivar MFA
              </Button>
            </div>
          </form>
        )}
      </Card>
    </>
  );
}
