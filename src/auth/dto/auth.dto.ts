import { ApiProperty, OmitType } from '@nestjs/swagger';
import {
  IsEmail,
  IsUUID,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { IsBusinessName, NoMarkup } from '../../common/dto/business-name.js';
import { IsStrongPassword } from '../../common/dto/password-policy.js';
import { UserRole } from '../../generated/prisma/enums.js';

export class RegisterBusinessAdminDto {
  /** @example Andrés Gómez */
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  @NoMarkup()
  fullName: string;

  /** @example admin@golazo.co */
  @IsEmail()
  email: string;

  /** Mínimo 8 caracteres, con letras y números. @example MiCancha2026! */
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  @IsStrongPassword()
  password: string;

  /** @example +57 300 123 4567 */
  @IsOptional()
  @IsString()
  @MaxLength(20)
  phone?: string;
}

/**
 * Registro de un negocio nuevo desde la página web: cuenta, negocio y 15 días de prueba.
 * Aquí el celular es obligatorio (en RegisterBusinessAdminDto es opcional), por eso se omite
 * el heredado y se declara de nuevo: si no, su @IsOptional saltaría la validación.
 */
export class SignupBusinessDto extends OmitType(RegisterBusinessAdminDto, [
  'phone',
] as const) {
  /** Celular de contacto del negocio. @example +57 300 123 4567 */
  @IsString()
  @IsNotEmpty()
  @MinLength(7)
  @MaxLength(20)
  phone: string;

  /** @example Cancha El Golazo */
  @IsBusinessName()
  businessName: string;

  /** @example Calle 10 # 5-20 */
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  @NoMarkup()
  address: string;

  /** @example Centro */
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  @NoMarkup()
  neighborhood: string;

  /** Ciudad del negocio (GET /catalogs/departments/:id/cities). */
  @IsUUID()
  cityId: string;
}

export class LoginDto {
  /** @example admin@micancha.co */
  @IsEmail()
  email: string;

  /** @example MiCancha2026! */
  @IsString()
  @IsNotEmpty()
  password: string;
}

export class ChangePasswordDto {
  /** Contraseña con la que inicia sesión hoy. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(72)
  currentPassword: string;

  /** Mínimo 8 caracteres con letras y números; debe ser distinta de la actual. @example NuevaClave2026! */
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  @IsStrongPassword()
  newPassword: string;
}

export class GoogleSignInDto {
  /** ID token devuelto por Google Sign-In en la app. */
  @IsString()
  @IsNotEmpty()
  idToken: string;
}

export class AppleSignInDto {
  /** identityToken devuelto por Sign in with Apple. */
  @IsString()
  @IsNotEmpty()
  identityToken: string;

  /** Apple solo envía el nombre en el primer inicio de sesión. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @NoMarkup()
  fullName?: string;
}

export class AuthUserDto {
  id: string;
  displayName: string;
  @ApiProperty({ enum: UserRole })
  role: UserRole;
  /** Solo importa para SUPER_ADMIN: si tiene MFA activado. */
  mfaEnabled: boolean;
}

export class AuthResponseDto {
  accessToken: string;
  /** De un solo uso: cámbialo por uno nuevo en POST /auth/refresh antes de que venza el access token. */
  refreshToken: string;
  user: AuthUserDto;
}

export class RefreshTokenDto {
  @IsString()
  @IsNotEmpty()
  refreshToken: string;
}

/** Respuesta de login cuando la cuenta tiene MFA: falta el segundo paso en POST /auth/mfa/login. */
export class MfaRequiredDto {
  @ApiProperty({ enum: [true] })
  mfaRequired: true;
  /** Vence en 5 minutos. */
  mfaToken: string;
}

export class MfaCodeDto {
  /** Código de 6 dígitos del authenticator (aún no hay códigos de recuperación en el setup). */
  @IsString()
  @Matches(/^\d{6}$/, { message: 'code debe ser un código de 6 dígitos' })
  code: string;
}

export class MfaDisableDto {
  /** Código de 6 dígitos del authenticator, o un código de recuperación. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  code: string;
}

export class MfaLoginDto {
  @IsString()
  @IsNotEmpty()
  mfaToken: string;

  /** Código de 6 dígitos del authenticator, o un código de recuperación (p. ej. A1B2C-D3E4F). */
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  code: string;
}

export class MfaSetupResponseDto {
  /** Para ingresarlo a mano si no se puede escanear el QR. */
  secret: string;
  /** otpauth:// como imagen PNG en base64, lista para un <img src>. */
  qrCodeDataUrl: string;
}

export class MfaConfirmResponseDto {
  /**
   * Muéstralos una sola vez: después solo se guarda su hash y no se pueden
   * volver a consultar. Cada uno sirve para un solo ingreso.
   */
  recoveryCodes: string[];
}
