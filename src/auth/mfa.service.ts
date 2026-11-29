import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';
import { generateSecret, generateURI, verify } from 'otplib';
import QRCode from 'qrcode';
import { otpSecret } from '../otp/otp.module.js';
import type { User } from '../generated/prisma/client.js';
import { UserRole } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';

const ISSUER = 'Mi Cancha';
const MFA_PENDING_PURPOSE = 'mfa-pending';
/** Minutos para completar el segundo paso tras la contraseña. */
const MFA_PENDING_TTL_SECONDS = 300;
/** ±1 paso de 30 s: tolera el reloj del celular sin abrir mucho la ventana. */
const EPOCH_TOLERANCE_SECONDS = 30;
const RECOVERY_CODES_COUNT = 8;

export interface MfaPendingPayload {
  sub: string;
  purpose: typeof MFA_PENDING_PURPOSE;
}

/**
 * MFA con TOTP (D16) para SUPER_ADMIN: el secreto nunca se guarda en texto
 * plano (se cifra con MFA_ENCRYPTION_KEY) y la verificación corre contra ese
 * secreto o, si no coincide, contra un código de recuperación (de un solo
 * uso, para cuando se pierde el celular con el authenticator).
 */
@Injectable()
export class MfaService {
  /** Secreto propio para el token "falta el segundo paso": nunca el de las sesiones. */
  private readonly pendingTokenSecret: string;
  private readonly encryptionKey: Buffer;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    config: ConfigService,
  ) {
    this.pendingTokenSecret = otpSecret(config);
    const key = Buffer.from(
      config.getOrThrow<string>('MFA_ENCRYPTION_KEY'),
      'base64',
    );
    if (key.length !== 32) {
      throw new Error(
        'MFA_ENCRYPTION_KEY debe decodificar a 32 bytes (AES-256)',
      );
    }
    this.encryptionKey = key;
  }

  /** Token corto (5 min) que prueba que la contraseña ya se validó; falta el código. */
  issuePendingToken(userId: string): Promise<string> {
    const payload: MfaPendingPayload = {
      sub: userId,
      purpose: MFA_PENDING_PURPOSE,
    };
    return this.jwt.signAsync(payload, {
      secret: this.pendingTokenSecret,
      expiresIn: MFA_PENDING_TTL_SECONDS,
    });
  }

  /** userId si el token es válido, del segundo paso y no venció; lanza 401 si no. */
  async consumePendingToken(token: string): Promise<string> {
    try {
      const payload = await this.jwt.verifyAsync<MfaPendingPayload>(token, {
        secret: this.pendingTokenSecret,
      });
      if (payload.purpose !== MFA_PENDING_PURPOSE) throw new Error();
      return payload.sub;
    } catch {
      throw new UnauthorizedException(
        'El código de verificación venció: vuelve a iniciar sesión',
      );
    }
  }

  /**
   * Genera un secreto nuevo y su QR; hay que confirmarlo con /auth/mfa/confirm
   * para que quede activo (mientras tanto no afecta el login).
   */
  async setup(
    userId: string,
  ): Promise<{ secret: string; qrCodeDataUrl: string }> {
    const user = await this.requireSuperAdmin(userId);
    const secret = generateSecret();
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: user.id },
        data: { mfaEnabled: false, mfaSecretEnc: this.encrypt(secret) },
      }),
      // Un secreto nuevo invalida los códigos de recuperación del anterior.
      this.prisma.mfaRecoveryCode.deleteMany({ where: { userId: user.id } }),
    ]);
    const uri = generateURI({
      issuer: ISSUER,
      label: user.email ?? user.id,
      secret,
    });
    return { secret, qrCodeDataUrl: await QRCode.toDataURL(uri) };
  }

  /**
   * Activa MFA con el primer código del authenticator y entrega los códigos
   * de recuperación (en texto plano, una sola vez: después solo se guarda su hash).
   */
  async confirm(
    userId: string,
    code: string,
  ): Promise<{ recoveryCodes: string[] }> {
    const user = await this.requireSuperAdmin(userId);
    if (!user.mfaSecretEnc) {
      throw new BadRequestException(
        'Primero pide un código QR con POST /auth/mfa/setup',
      );
    }
    const secret = this.decrypt(user.mfaSecretEnc);
    if (
      !(
        await verify({
          secret,
          token: code,
          epochTolerance: EPOCH_TOLERANCE_SECONDS,
        })
      ).valid
    ) {
      throw new BadRequestException('Código incorrecto');
    }
    const recoveryCodes = Array.from(
      { length: RECOVERY_CODES_COUNT },
      generateRecoveryCode,
    );
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: user.id },
        data: { mfaEnabled: true },
      }),
      this.prisma.mfaRecoveryCode.deleteMany({ where: { userId: user.id } }),
      this.prisma.mfaRecoveryCode.createMany({
        data: recoveryCodes.map((recoveryCode) => ({
          userId: user.id,
          codeHash: hashRecoveryCode(recoveryCode),
        })),
      }),
    ]);
    return { recoveryCodes };
  }

  /** Pide un código vigente (TOTP o de recuperación) para apagar MFA. */
  async disable(userId: string, code: string): Promise<void> {
    const user = await this.requireSuperAdmin(userId);
    if (!user.mfaEnabled) {
      throw new BadRequestException('MFA no está activado en esta cuenta');
    }
    if (!(await this.verifyCode(user, code))) {
      throw new BadRequestException('Código incorrecto');
    }
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: user.id },
        data: { mfaEnabled: false, mfaSecretEnc: null },
      }),
      this.prisma.mfaRecoveryCode.deleteMany({ where: { userId: user.id } }),
    ]);
  }

  /** true si [code] es un TOTP vigente o un código de recuperación (lo consume). */
  async verifyCode(
    user: Pick<User, 'id' | 'mfaSecretEnc'>,
    code: string,
  ): Promise<boolean> {
    const token = code.trim();
    if (user.mfaSecretEnc) {
      const secret = this.decrypt(user.mfaSecretEnc);
      const { valid } = await verify({
        secret,
        token,
        epochTolerance: EPOCH_TOLERANCE_SECONDS,
      });
      if (valid) return true;
    }
    const { count } = await this.prisma.mfaRecoveryCode.deleteMany({
      where: { userId: user.id, codeHash: hashRecoveryCode(token) },
    });
    return count === 1;
  }

  private async requireSuperAdmin(userId: string): Promise<User> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('Solo un super admin puede configurar MFA');
    }
    return user;
  }

  private encrypt(secret: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey, iv);
    const enc = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), enc]).toString('base64');
  }

  private decrypt(blob: string): string {
    const buf = Buffer.from(blob, 'base64');
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const enc = buf.subarray(28);
    const decipher = createDecipheriv('aes-256-gcm', this.encryptionKey, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString(
      'utf8',
    );
  }
}

/** "A1B2C-D3E4F": 40 bits al azar, suficiente para un código de un solo uso. */
function generateRecoveryCode(): string {
  const hex = randomBytes(5).toString('hex').toUpperCase();
  return `${hex.slice(0, 5)}-${hex.slice(5)}`;
}

function hashRecoveryCode(code: string): string {
  return createHash('sha256').update(code.trim().toUpperCase()).digest('hex');
}
