import { createContext, useContext } from 'react';
import type { AuthUser } from './types';

export interface AuthContextValue {
  user: AuthUser | null;
  /** true si la cuenta tiene MFA: hay que completar con verifyMfa(code) en vez de haber entrado ya. */
  login: (email: string, password: string) => Promise<{ mfaRequired: boolean }>;
  /** Segundo paso del login cuando login() devolvió mfaRequired: true. */
  verifyMfa: (code: string) => Promise<void>;
  /** Refresca `user` (p. ej. tras activar o apagar MFA en /seguridad). */
  refreshUser: () => Promise<void>;
  logout: () => void;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth debe usarse dentro de AuthProvider');
  return context;
}
