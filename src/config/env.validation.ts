import { plainToInstance, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MinLength,
  validateSync,
} from 'class-validator';

export class EnvironmentVariables {
  @IsIn(['development', 'production', 'test'])
  NODE_ENV: string = 'development';

  @Type(() => Number)
  @IsInt()
  PORT: number = 3000;

  @IsString()
  @IsNotEmpty()
  DATABASE_URL: string;

  /** Clave privada RS256 (PEM en base64) con la que la API firma los JWT de sesión. */
  @IsString()
  @IsNotEmpty()
  JWT_PRIVATE_KEY: string;

  /** Clave pública RS256 (PEM en base64) con la que se verifican esos JWT. */
  @IsString()
  @IsNotEmpty()
  JWT_PUBLIC_KEY: string;

  /** Vigencia del access token. Corto a propósito: la sesión se renueva con un refresh token (D13). */
  @IsString()
  JWT_EXPIRES_IN: string = '15m';

  /** Días que dura el refresh token (D13); el usuario no tiene que volver a loguearse antes. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  REFRESH_TOKEN_DAYS: number = 30;

  /** Origen de la app web del negocio, a donde lleva el «entrar como negocio» del panel admin. */
  @IsOptional()
  @IsString()
  NEGOCIO_APP_URL: string = 'https://negocio.micanchaapp.com';

  /** Desfase horario del negocio, p. ej. -05:00 para Colombia. */
  @Matches(/^[+-]\d{2}:\d{2}$/)
  APP_UTC_OFFSET: string = '-05:00';

  /** Claves VAPID de las notificaciones push web (`npx web-push generate-vapid-keys`). */
  @IsOptional()
  @IsString()
  VAPID_PUBLIC_KEY?: string;

  @IsOptional()
  @IsString()
  VAPID_PRIVATE_KEY?: string;

  /** Contacto del servidor push (mailto:…). */
  @IsOptional()
  @IsString()
  VAPID_SUBJECT?: string;

  /** Client IDs de Google aceptados como audiencia, separados por coma. */
  @IsOptional()
  @IsString()
  GOOGLE_CLIENT_IDS?: string;

  /** Bundle IDs / Service IDs de Apple aceptados como audiencia, separados por coma. */
  @IsOptional()
  @IsString()
  APPLE_CLIENT_IDS?: string;

  /** Cuenta de Koofr donde se guardan las imágenes (correo de inicio de sesión). */
  @IsOptional()
  @IsString()
  KOOFR_EMAIL?: string;

  /** Contraseña de aplicación de Koofr (no la contraseña de la cuenta). */
  @IsOptional()
  @IsString()
  KOOFR_APP_PASSWORD?: string;

  /** Raíz WebDAV de Koofr. */
  @IsString()
  KOOFR_WEBDAV_URL: string = 'https://app.koofr.net/dav/Koofr';

  /** Carpeta raíz de la app dentro del almacenamiento. */
  @Matches(/^[\w-]+(\/[\w-]+)*$/)
  STORAGE_ROOT: string = 'mi-cancha';

  /** URL pública de la API para armar enlaces absolutos (p. ej. https://mi-cancha-api.vercel.app). */
  @IsOptional()
  @IsString()
  PUBLIC_API_URL?: string;

  /**
   * Orígenes externos (separados por coma) autorizados a llamar la API desde
   * el navegador con CORS, p. ej. "https://app.midominio.com,https://negocio.midominio.com".
   * El panel (/admin) y la web de reservas (/reservar) los sirve esta misma
   * API, así que son same-origin y no necesitan estar aquí. Sin esta
   * variable, CORS queda deshabilitado (ningún origen externo puede leer
   * las respuestas desde un navegador); la app Flutter no usa CORS.
   */
  @IsOptional()
  @IsString()
  CORS_ORIGINS?: string;

  // --- SMS con Twilio (códigos OTP). Sin estas variables, fuera de
  // producción no se envían SMS y el código es el fijo de desarrollo. ---

  /** Account SID (AC…). */
  @IsOptional()
  @Matches(/^AC[0-9a-f]{32}$/)
  TWILIO_ACCOUNT_SID?: string;

  /** API Key (SK…) y su secreto: recomendado en lugar del Auth Token. */
  @IsOptional()
  @Matches(/^SK[0-9a-f]{32}$/)
  TWILIO_API_KEY_SID?: string;

  @IsOptional()
  @IsString()
  TWILIO_API_KEY_SECRET?: string;

  /** Auth Token de la cuenta (solo si no se usa API Key). */
  @IsOptional()
  @IsString()
  TWILIO_AUTH_TOKEN?: string;

  /** Número de Twilio en E.164 (+1…) o Messaging Service SID (MG…). */
  @IsOptional()
  @Matches(/^(\+[1-9]\d{6,14}|MG[0-9a-f]{32})$/)
  TWILIO_FROM_NUMBER?: string;

  /**
   * Clave del widget del iPhone (`GET /widget/stats`, header `x-widget-key`). Sin ella el
   * endpoint responde 404. `openssl rand -hex 32`.
   */
  @IsOptional()
  @IsString()
  @MinLength(32)
  WIDGET_API_KEY?: string;

  /** Secreto para el HMAC de los códigos OTP y de las IP en auditoría (mín. 32). */
  @IsString()
  @MinLength(32)
  OTP_SECRET: string;

  /**
   * Clave AES-256 (32 bytes en base64) con la que se cifra el secreto TOTP de
   * MFA (D16) antes de guardarlo: openssl rand -base64 32.
   */
  @IsString()
  @IsNotEmpty()
  MFA_ENCRYPTION_KEY: string;
}

export function validateEnv(
  config: Record<string, unknown>,
): EnvironmentVariables {
  const validated = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });
  const errors = validateSync(validated);
  if (errors.length > 0) {
    throw new Error(`Variables de entorno inválidas:\n${errors.toString()}`);
  }
  return validated;
}
