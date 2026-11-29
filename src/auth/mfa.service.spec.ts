import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { generate } from 'otplib';
import {
  createPrismaMock,
  PrismaMock,
} from '../../test/support/prisma-mock.js';
import { UserRole } from '../generated/prisma/enums.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { MfaService } from './mfa.service.js';

const ENC_KEY = Buffer.alloc(32, 7).toString('base64');

function config(overrides: Record<string, string> = {}) {
  return new ConfigService({
    OTP_SECRET: 'o'.repeat(32),
    MFA_ENCRYPTION_KEY: ENC_KEY,
    ...overrides,
  });
}

function superAdmin(overrides: Record<string, unknown> = {}) {
  return {
    id: 'sa-1',
    email: 'admin@micancha.co',
    role: UserRole.SUPER_ADMIN,
    mfaEnabled: false,
    mfaSecretEnc: null as string | null,
    ...overrides,
  };
}

describe('MfaService', () => {
  let prisma: PrismaMock;
  let service: MfaService;
  // JwtService real: firma y verifica igual que en producción (con el secreto de los OTP).
  const jwt = new JwtService();

  beforeEach(() => {
    prisma = createPrismaMock();
    service = new MfaService(prisma as unknown as PrismaService, jwt, config());
  });

  it('rechaza una MFA_ENCRYPTION_KEY que no decodifica a 32 bytes', () => {
    expect(
      () =>
        new MfaService(
          prisma as unknown as PrismaService,
          jwt,
          config({ MFA_ENCRYPTION_KEY: Buffer.alloc(16).toString('base64') }),
        ),
    ).toThrow(/32 bytes/);
  });

  describe('setup', () => {
    it('solo deja configurar MFA a un super admin', async () => {
      prisma.user.findUnique.mockResolvedValue({
        ...superAdmin(),
        role: UserRole.ADMIN_NEGOCIO,
      });
      await expect(service.setup('u-1')).rejects.toThrow(ForbiddenException);
    });

    it('genera un secreto, lo cifra (nunca en texto plano) y da un QR', async () => {
      prisma.user.findUnique.mockResolvedValue(superAdmin());

      const result = await service.setup('sa-1');

      expect(result.secret).toMatch(/^[A-Z2-7]+$/); // base32
      expect(result.qrCodeDataUrl).toMatch(/^data:image\/png;base64,/);
      const { data } = prisma.user.update.mock.calls[0][0];
      expect(data.mfaEnabled).toBe(false);
      expect(data.mfaSecretEnc).not.toContain(result.secret);
      // Borra códigos de recuperación de un secreto anterior, si había.
      expect(prisma.mfaRecoveryCode.deleteMany).toHaveBeenCalledWith({
        where: { userId: 'sa-1' },
      });
    });
  });

  describe('confirm', () => {
    it('activa MFA con el primer código y entrega 8 códigos de recuperación', async () => {
      prisma.user.findUnique.mockResolvedValue(superAdmin());
      const { secret } = await service.setup('sa-1');
      const encrypted = prisma.user.update.mock.calls[0][0].data.mfaSecretEnc;
      prisma.user.findUnique.mockResolvedValue(
        superAdmin({ mfaSecretEnc: encrypted }),
      );
      const code = await generate({ secret });

      const result = await service.confirm('sa-1', code);

      expect(result.recoveryCodes).toHaveLength(8);
      expect(new Set(result.recoveryCodes).size).toBe(8); // todos distintos
      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'sa-1' },
        data: { mfaEnabled: true },
      });
      expect(prisma.mfaRecoveryCode.createMany).toHaveBeenCalled();
    });

    it('rechaza un código incorrecto y no activa MFA', async () => {
      prisma.user.findUnique.mockResolvedValue(superAdmin());
      const { secret } = await service.setup('sa-1');
      const encrypted = prisma.user.update.mock.calls[0][0].data.mfaSecretEnc;
      prisma.user.findUnique.mockResolvedValue(
        superAdmin({ mfaSecretEnc: encrypted }),
      );
      void secret;

      await expect(service.confirm('sa-1', '000000')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('exige haber llamado /setup primero', async () => {
      prisma.user.findUnique.mockResolvedValue(superAdmin());
      await expect(service.confirm('sa-1', '123456')).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('verifyCode', () => {
    it('acepta el TOTP vigente', async () => {
      prisma.user.findUnique.mockResolvedValue(superAdmin());
      const { secret } = await service.setup('sa-1');
      const encrypted = prisma.user.update.mock.calls[0][0].data.mfaSecretEnc;
      const user = superAdmin({ mfaEnabled: true, mfaSecretEnc: encrypted });
      const code = await generate({ secret });

      await expect(service.verifyCode(user, code)).resolves.toBe(true);
    });

    it('rechaza un TOTP incorrecto sin códigos de recuperación de por medio', async () => {
      prisma.user.findUnique.mockResolvedValue(superAdmin());
      const { secret } = await service.setup('sa-1');
      void secret;
      const encrypted = prisma.user.update.mock.calls[0][0].data.mfaSecretEnc;
      const user = superAdmin({ mfaEnabled: true, mfaSecretEnc: encrypted });
      prisma.mfaRecoveryCode.deleteMany.mockResolvedValue({ count: 0 });

      await expect(service.verifyCode(user, '000000')).resolves.toBe(false);
    });

    it('acepta un código de recuperación válido y lo consume (de un solo uso)', async () => {
      const user = superAdmin({ mfaEnabled: true });
      prisma.mfaRecoveryCode.deleteMany.mockResolvedValue({ count: 1 });

      await expect(service.verifyCode(user, 'A1B2C-D3E4F')).resolves.toBe(true);
      expect(prisma.mfaRecoveryCode.deleteMany).toHaveBeenCalledWith({
        where: {
          userId: 'sa-1',
          codeHash: expect.any(String),
        },
      });
    });
  });

  describe('disable', () => {
    it('apaga MFA y borra el secreto y los códigos de recuperación', async () => {
      prisma.user.findUnique.mockResolvedValue(superAdmin());
      const { secret } = await service.setup('sa-1');
      const encrypted = prisma.user.update.mock.calls[0][0].data.mfaSecretEnc;
      prisma.user.findUnique.mockResolvedValue(
        superAdmin({ mfaEnabled: true, mfaSecretEnc: encrypted }),
      );
      const code = await generate({ secret });

      await service.disable('sa-1', code);

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'sa-1' },
        data: { mfaEnabled: false, mfaSecretEnc: null },
      });
    });

    it('rechaza desactivar si MFA no estaba activado', async () => {
      prisma.user.findUnique.mockResolvedValue(superAdmin());
      await expect(service.disable('sa-1', '123456')).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('token pendiente del segundo paso', () => {
    it('se puede consumir y da el mismo userId con el que se emitió', async () => {
      const token = await service.issuePendingToken('sa-1');
      await expect(service.consumePendingToken(token)).resolves.toBe('sa-1');
    });

    it('rechaza un token con otro propósito (p. ej. el de verificación de OTP)', async () => {
      const foreign = await jwt.signAsync(
        { sub: 'sa-1', purpose: 'phone-verified' },
        { secret: 'o'.repeat(32) },
      );
      await expect(service.consumePendingToken(foreign)).rejects.toThrow();
    });
  });
});
