import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule, JwtSignOptions } from '@nestjs/jwt';
import { ActiveSubscriptionGuard } from '../common/auth/active-subscription.guard.js';
import { JwtAuthGuard } from '../common/auth/jwt-auth.guard.js';
import { RolesGuard } from '../common/auth/roles.guard.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { MfaService } from './mfa.service.js';
import { SocialTokenVerifier } from './social-token.verifier.js';

@Module({
  imports: [
    // RS256: solo quien tenga la clave privada puede firmar tokens. Conocer la
    // clave pública (o incluso filtrarla) no permite forjar un JWT, a
    // diferencia del secreto simétrico (HS256) que usaba antes esta API.
    JwtModule.registerAsync({
      global: true,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        privateKey: Buffer.from(
          config.getOrThrow<string>('JWT_PRIVATE_KEY'),
          'base64',
        ),
        publicKey: Buffer.from(
          config.getOrThrow<string>('JWT_PUBLIC_KEY'),
          'base64',
        ),
        signOptions: {
          algorithm: 'RS256',
          expiresIn: config.getOrThrow<string>(
            'JWT_EXPIRES_IN',
          ) as JwtSignOptions['expiresIn'],
        },
        verifyOptions: {
          algorithms: ['RS256'],
        },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    SocialTokenVerifier,
    MfaService,
    // El orden importa: se autentica, se autorizan los roles y, para los
    // negocios, se exige plan activo en cualquier escritura.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: ActiveSubscriptionGuard },
  ],
})
export class AuthModule {}
