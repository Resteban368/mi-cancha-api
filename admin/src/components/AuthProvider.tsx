import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, ApiError, configureApi, type Tokens } from '../lib/api';
import { AuthContext } from '../lib/auth-context';
import type { AuthResponse, AuthUser, MfaRequiredResponse } from '../lib/types';

const STORAGE_KEY = 'mi-cancha-admin-session';
const NOT_SUPER_ADMIN_MESSAGE =
  'Esta cuenta no tiene acceso al panel de administración';

interface Session extends Tokens {
  user: AuthUser;
}

function readSession(): Session | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}

function writeSession(session: Session | null) {
  try {
    if (session) localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Sin almacenamiento la sesión dura lo que la pestaña.
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(() => readSession());
  // El token del primer paso (contraseña ya validada, falta el código MFA).
  const mfaToken = useRef<string | null>(null);

  const logout = useCallback(() => {
    // Revoca el refresh token en el servidor; si falla, de todos modos se
    // cierra la sesión localmente (puede que ya no exista o ya haya vencido).
    if (session) {
      void api('/auth/logout', {
        method: 'POST',
        body: { refreshToken: session.refreshToken },
      }).catch(() => {});
    }
    writeSession(null);
    configureApi(null, { onRefreshed: () => {}, onUnauthorized: () => {} });
    setSession(null);
  }, [session]);

  // El access token dura 15 min: cuando api() lo renueva sola con el refresh
  // token, aquí se guarda el par nuevo sin tocar el resto de la sesión.
  const persistTokens = useCallback((tokens: Tokens) => {
    setSession((current) => {
      if (!current) return current;
      const next = { ...current, ...tokens };
      writeSession(next);
      return next;
    });
  }, []);

  // Se configura en el render para que el primer fetch ya lleve el token.
  configureApi(session, { onRefreshed: persistTokens, onUnauthorized: logout });

  const completeLogin = useCallback((result: AuthResponse) => {
    if (result.user.role !== 'SUPER_ADMIN') {
      throw new ApiError(403, NOT_SUPER_ADMIN_MESSAGE);
    }
    mfaToken.current = null;
    const next = {
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      user: result.user,
    };
    writeSession(next);
    setSession(next);
  }, []);

  const login = useCallback(
    async (
      email: string,
      password: string,
    ): Promise<{ mfaRequired: boolean }> => {
      configureApi(null, { onRefreshed: () => {}, onUnauthorized: () => {} });
      const result = await api<AuthResponse | MfaRequiredResponse>(
        '/auth/business/login',
        {
          method: 'POST',
          body: { email, password },
        },
      );
      if ('mfaRequired' in result) {
        mfaToken.current = result.mfaToken;
        return { mfaRequired: true };
      }
      completeLogin(result);
      return { mfaRequired: false };
    },
    [completeLogin],
  );

  const verifyMfa = useCallback(
    async (code: string) => {
      if (!mfaToken.current) {
        throw new ApiError(400, 'Vuelve a escribir tu email y contraseña');
      }
      const result = await api<AuthResponse>('/auth/mfa/login', {
        method: 'POST',
        body: { mfaToken: mfaToken.current, code },
      });
      completeLogin(result);
    },
    [completeLogin],
  );

  // Tras activar o apagar MFA en /seguridad, refresca el estado sin recargar la página.
  const refreshUser = useCallback(async () => {
    const user = await api<AuthUser>('/auth/me');
    setSession((current) => {
      if (!current) return current;
      const next = { ...current, user };
      writeSession(next);
      return next;
    });
  }, []);

  const value = useMemo(
    () => ({
      user: session?.user ?? null,
      login,
      verifyMfa,
      refreshUser,
      logout,
    }),
    [session, login, verifyMfa, refreshUser, logout],
  );
  return <AuthContext value={value}>{children}</AuthContext>;
}
