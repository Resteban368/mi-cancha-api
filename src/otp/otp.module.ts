import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service.js';
import { SmsModule } from '../sms/sms.module.js';
import { DevSmsService, SmsService } from '../sms/sms.service.js';
import { OtpController } from './otp.controller.js';
import { OtpService } from './otp.service.js';

/**
 * Secreto propio de los OTP y de las IP en auditoría: nunca el de las
 * sesiones (que ahora firma con un par de claves RS256, no con un secreto
 * simétrico), para que la prueba de verificación no sirva como token de sesión.
 */
export function otpSecret(config: ConfigService): string {
  return config.getOrThrow<string>('OTP_SECRET');
}

/** Código fijo en desarrollo sin Twilio (nunca en producción). */
export const DEV_OTP_CODE = '123456';

@Module({
  imports: [SmsModule],
  controllers: [OtpController],
  providers: [
    {
      provide: OtpService,
      inject: [PrismaService, SmsService, JwtService, ConfigService],
      useFactory: (
        prisma: PrismaService,
        sms: SmsService,
        jwt: JwtService,
        config: ConfigService,
      ) =>
        new OtpService(prisma, sms, jwt, {
          secret: otpSecret(config),
          fixedCode:
            sms instanceof DevSmsService &&
            config.get<string>('NODE_ENV') !== 'production'
              ? DEV_OTP_CODE
              : null,
        }),
    },
  ],
  exports: [OtpService],
})
export class OtpModule {}
