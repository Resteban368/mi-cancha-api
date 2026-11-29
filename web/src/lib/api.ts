export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

/** Se emite cuando la API rechaza una sesión iniciada porque la cuenta fue bloqueada. */
export const ACCOUNT_BANNED_EVENT = 'mi-cancha:account-banned';
/** El refresh token no sirvió para renovar (vencido o revocado): hay que volver a ingresar. */
export const SESSION_EXPIRED_EVENT = 'mi-cancha:session-expired';
/** api() renovó la sesión sola; el detail trae el access y el refresh token nuevos. */
export const TOKENS_REFRESHED_EVENT = 'mi-cancha:tokens-refreshed';

export interface RefreshedTokens {
  accessToken: string;
  refreshToken: string;
}

let currentRefreshToken: string | null = null;
// Si varias peticiones chocan con un 401 a la vez, renuevan una sola vez entre todas.
let refreshing: Promise<RefreshedTokens | null> | null = null;

/** Lo mantiene al día el SessionProvider: el refresh token vigente, o null sin sesión. */
export function registerRefreshToken(token: string | null) {
  currentRefreshToken = token;
}

async function doFetch(
  path: string,
  options: { method?: Method; body?: unknown; keepalive?: boolean },
  token: string | null,
) {
  return fetch(`/api/v1${path}`, {
    method: options.method ?? 'GET',
    keepalive: options.keepalive,
    headers: {
      'Content-Type': 'application/json',
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}

/** El access token dura 15 min: pide uno nuevo con el refresh token (de un solo uso). */
function refresh(): Promise<RefreshedTokens | null> {
  if (!currentRefreshToken) return Promise.resolve(null);
  refreshing ??= doFetch(
    '/auth/refresh',
    { method: 'POST', body: { refreshToken: currentRefreshToken } },
    null,
  )
    .then(async (response) => {
      if (!response.ok) return null;
      const next = (await response.json()) as RefreshedTokens;
      currentRefreshToken = next.refreshToken;
      window.dispatchEvent(
        new CustomEvent(TOKENS_REFRESHED_EVENT, { detail: next }),
      );
      return next;
    })
    .catch(() => null)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

/** Petición a /api/v1 con el token del jugador si hay sesión. */
export async function api<T>(
  path: string,
  options: {
    method?: Method;
    body?: unknown;
    token?: string | null;
    /** Termina aunque se cierre la página (para soltar un apartado). */
    keepalive?: boolean;
  } = {},
): Promise<T> {
  let response = await doFetch(path, options, options.token ?? null);

  if (response.status === 401 && options.token) {
    const renewed = await refresh();
    response = renewed
      ? await doFetch(path, options, renewed.accessToken)
      : response;
  }

  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as {
      message?: string | string[];
      code?: string;
    } | null;
    const message = Array.isArray(payload?.message)
      ? payload.message.join('. ')
      : (payload?.message ?? `Error ${response.status}`);
    // Con sesión iniciada, la cuenta pudo bloquearse mientras estaba abierta.
    if (options.token && payload?.code === 'ACCOUNT_BANNED') {
      window.dispatchEvent(new Event(ACCOUNT_BANNED_EVENT));
    } else if (response.status === 401 && options.token) {
      // Ni renovando se pudo: el refresh token también venció o se revocó.
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    }
    throw new ApiError(response.status, message, payload?.code);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof TypeError)
    return 'No se pudo conectar. Revisa tu internet e inténtalo de nuevo.';
  return 'Ocurrió un error inesperado';
}
