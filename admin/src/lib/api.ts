export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface Tokens {
  accessToken: string;
  refreshToken: string;
}

let tokens: Tokens | null = null;
let onRefreshed: ((tokens: Tokens) => void) | null = null;
let onUnauthorized: (() => void) | null = null;
// Si varias peticiones chocan con un 401 a la vez, renuevan una sola vez entre todas.
let refreshing: Promise<Tokens | null> | null = null;

/**
 * Lo configura el AuthProvider al iniciar o cerrar sesión. onRefreshed guarda
 * el access token nuevo (y el refresh token rotado) cuando `api()` renueva la
 * sesión sola tras un 401; onUnauthorized cierra la sesión si ni renovando se
 * pudo (refresh token vencido, revocado, o la cuenta se bloqueó).
 */
export function configureApi(
  next: Tokens | null,
  handlers: {
    onRefreshed: (tokens: Tokens) => void;
    onUnauthorized: () => void;
  },
) {
  tokens = next;
  onRefreshed = handlers.onRefreshed;
  onUnauthorized = handlers.onUnauthorized;
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
type Options = { method?: Method; body?: unknown };

async function rawFetch(
  path: string,
  options: Options,
  accessToken: string | null,
) {
  const isFormData =
    typeof FormData !== 'undefined' && options.body instanceof FormData;
  const headers: Record<string, string> = {
    ...(accessToken && { Authorization: `Bearer ${accessToken}` }),
  };
  if (!isFormData) headers['Content-Type'] = 'application/json';

  return fetch(`/api/v1${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: isFormData
      ? (options.body as FormData)
      : options.body === undefined
        ? undefined
        : JSON.stringify(options.body),
  });
}

/** El access token dura 15 min: pide uno nuevo con el refresh token (de un solo uso). */
function refresh(): Promise<Tokens | null> {
  if (!tokens) return Promise.resolve(null);
  refreshing ??= rawFetch(
    '/auth/refresh',
    { method: 'POST', body: { refreshToken: tokens.refreshToken } },
    null,
  )
    .then(async (response) => {
      if (!response.ok) return null;
      const next = (await response.json()) as Tokens;
      tokens = next;
      onRefreshed?.(next);
      return next;
    })
    .catch(() => null)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

export async function api<T>(path: string, options: Options = {}): Promise<T> {
  let response = await rawFetch(path, options, tokens?.accessToken ?? null);

  if (response.status === 401 && tokens) {
    const renewed = await refresh();
    if (renewed) response = await rawFetch(path, options, renewed.accessToken);
  }
  if (response.status === 401 && tokens) onUnauthorized?.();

  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as {
      message?: string | string[];
    } | null;
    const message = Array.isArray(payload?.message)
      ? payload.message.join('. ')
      : (payload?.message ?? `Error ${response.status}`);
    throw new ApiError(response.status, message);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

/** Descarga un archivo (p. ej. un PDF) con la sesión actual; devuelve el contenido y el nombre que da la API. */
export async function apiBlob(path: string): Promise<{ blob: Blob; filename: string | null }> {
  let response = await rawFetch(path, {}, tokens?.accessToken ?? null);
  if (response.status === 401 && tokens) {
    const renewed = await refresh();
    if (renewed) response = await rawFetch(path, {}, renewed.accessToken);
  }
  if (response.status === 401 && tokens) onUnauthorized?.();
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { message?: string | string[] } | null;
    const message = Array.isArray(payload?.message)
      ? payload.message.join('. ')
      : (payload?.message ?? `Error ${response.status}`);
    throw new ApiError(response.status, message);
  }
  const disposition = response.headers.get('content-disposition') ?? '';
  return { blob: await response.blob(), filename: /filename="?([^";]+)"?/.exec(disposition)?.[1] ?? null };
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof TypeError) return 'No se pudo conectar con la API';
  return 'Ocurrió un error inesperado';
}
