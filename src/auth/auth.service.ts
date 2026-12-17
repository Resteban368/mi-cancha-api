import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import bcrypt from 'bcryptjs';
import type { AuthPayload } from '../common/auth/auth-payload.js';
import { assertNotBanned } from '../common/auth/banned-users.service.js';
import { RefreshTokenService } from '../common/auth/refresh-token.service.js';
import type { Prisma, User } from '../generated/prisma/client.js';
import { UserOrigin, UserRole } from '../generated/prisma/enums.js';
import { requireCity } from '../catalogs/dto/location.dto.js';
import { createTrialSubscription } from '../common/trial.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  AppleSignInDto,
  AuthResponseDto,
  AuthUserDto,
  ChangePasswordDto,
  GoogleSignInDto,
  LoginDto,
  MfaLoginDto,
  MfaRequiredDto,
  RefreshTokenDto,
  RegisterBusinessAdminDto,
  SignupBusinessDto,
} from './dto/auth.dto.js';
import { MfaService } from './mfa.service.js';
import {
  SocialIdentity,
  SocialTokenVerifier,
} from './social-token.verifier.js';

const BCRYPT_ROUNDS = 12;
const BUSINESS_ROLES: UserRole[] = [
  UserRole.ADMIN_NEGOCIO,
  UserRole.SUPER_ADMIN,
];

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly socialVerifier: SocialTokenVerifier,
    private readonly refreshTokens: RefreshTokenService,
    private readonly mfa: MfaService,
  ) {}

  async registerBusinessAdmin(
    dto: RegisterBusinessAdminDto,
  ): Promise<AuthResponseDto> {
    const email = dto.email.toLowerCase();
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      throw new ConflictException('El email ya está registrado');
    }
    const user = await this.prisma.user.create({
      data: {
        email,
        passwordHash: await bcrypt.hash(dto.password, BCRYPT_ROUNDS),
        displayName: dto.fullName,
        phone: dto.phone,
        role: UserRole.ADMIN_NEGOCIO,
      },
    });
    return this.issueSession(user);
  }

  /**
   * Alta de un negocio por su cuenta (formulario de la página web): crea el usuario, el negocio
   * y la suscripción de prueba de 15 días con el plan «Prueba», y deja la sesión abierta.
   */
  async signupBusiness(dto: SignupBusinessDto): Promise<AuthResponseDto> {
    const email = dto.email.toLowerCase();
    if (await this.prisma.user.findUnique({ where: { email } })) {
      throw new ConflictException('El email ya está registrado');
    }
    await requireCity(this.prisma, dto.cityId);
    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);

    const user = await this.prisma.$transaction(async (tx) => {
      const owner = await tx.user.create({
        data: {
          email,
          passwordHash,
          displayName: dto.fullName,
          phone: dto.phone,
          role: UserRole.ADMIN_NEGOCIO,
        },
      });
      const business = await tx.business.create({
        data: {
          name: dto.businessName,
          address: dto.address,
          neighborhood: dto.neighborhood,
          cityId: dto.cityId,
          ownerId: owner.id,
        },
      });
      await createTrialSubscription(tx, business.id);
      return owner;
    });
    return this.issueSession(user);
  }

  async loginBusiness(
    dto: LoginDto,
  ): Promise<AuthResponseDto | MfaRequiredDto> {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email.toLowerCase() },
    });
    const passwordMatches = user?.passwordHash
      ? await bcrypt.compare(dto.password, user.passwordHash)
      : false;
    if (!user || !passwordMatches || !BUSINESS_ROLES.includes(user.role)) {
      throw new UnauthorizedException('Credenciales inválidas');
    }
    if (user.mfaEnabled) {
      assertNotBanned(user);
      return {
        mfaRequired: true,
        mfaToken: await this.mfa.issuePendingToken(user.id),
      };
    }
    return this.issueSession(user);
  }

  /** Segundo paso del login cuando la cuenta tiene MFA: el código TOTP o de recuperación. */
  async loginMfa(dto: MfaLoginDto): Promise<AuthResponseDto> {
    const userId = await this.mfa.consumePendingToken(dto.mfaToken);
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !(await this.mfa.verifyCode(user, dto.code))) {
      throw new UnauthorizedException('Código incorrecto o vencido');
    }
    return this.issueSession(user);
  }

  /** Cambia la contraseña del negocio; exige la actual para confirmar que es su dueño. */
  async changePassword(userId: string, dto: ChangePasswordDto): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('El usuario ya no existe');
    if (!user.passwordHash) {
      throw new BadRequestException('Esta cuenta no tiene contraseña');
    }
    // 400 y no 401: un 401 haría que la app cierre la sesión.
    if (!(await bcrypt.compare(dto.currentPassword, user.passwordHash))) {
      throw new BadRequestException('La contraseña actual no es correcta');
    }
    if (dto.currentPassword === dto.newPassword) {
      throw new BadRequestException(
        'La nueva contraseña debe ser distinta de la actual',
      );
    }
    await this.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await bcrypt.hash(dto.newPassword, BCRYPT_ROUNDS) },
    });
    // Cambiar la contraseña cierra las demás sesiones: ya no pueden renovar su token.
    await this.refreshTokens.revokeAllForUser(user.id);
  }

  /** Renueva la sesión: el refresh token se consume (de un solo uso) y se emite uno nuevo. */
  async refresh(dto: RefreshTokenDto): Promise<AuthResponseDto> {
    const userId = await this.refreshTokens.consume(dto.refreshToken);
    const user = userId
      ? await this.prisma.user.findUnique({ where: { id: userId } })
      : null;
    if (!user) {
      throw new UnauthorizedException('Refresh token inválido o vencido');
    }
    return this.issueSession(user);
  }

  /** Cierra la sesión: revoca el refresh token para que ya no sirva (el access token sigue hasta vencer). */
  async logout(dto: RefreshTokenDto): Promise<void> {
    await this.refreshTokens.revoke(dto.refreshToken);
  }

  async signInWithGoogle(dto: GoogleSignInDto): Promise<AuthResponseDto> {
    const identity = await this.socialVerifier.verifyGoogle(dto.idToken);
    const user = await this.findOrCreatePlayer(
      { googleSub: identity.sub },
      identity,
    );
    return this.issueSession(user);
  }

  async signInWithApple(dto: AppleSignInDto): Promise<AuthResponseDto> {
    const identity = await this.socialVerifier.verifyApple(dto.identityToken);
    const user = await this.findOrCreatePlayer(
      { appleSub: identity.sub },
      { ...identity, name: dto.fullName ?? identity.name },
    );
    return this.issueSession(user);
  }

  async me(userId: string): Promise<AuthUserDto> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('El usuario ya no existe');
    return toAuthUser(user);
  }

  /**
   * Busca al jugador por su identificador del proveedor; si no existe, lo
   * vincula a una cuenta de jugador con el mismo email verificado o lo crea.
   */
  private async findOrCreatePlayer(
    providerKey: { googleSub: string } | { appleSub: string },
    identity: SocialIdentity,
  ): Promise<User> {
    const linked = await this.prisma.user.findUnique({ where: providerKey });
    if (linked) {
      assertNotBanned(linked);
      return linked;
    }

    const verifiedEmail = identity.emailVerified
      ? identity.email?.toLowerCase()
      : undefined;

    if (verifiedEmail) {
      const byEmail = await this.prisma.user.findUnique({
        where: { email: verifiedEmail },
      });
      if (byEmail) {
        if (byEmail.role !== UserRole.JUGADOR) {
          throw new ConflictException(
            'Este email pertenece a una cuenta de negocio',
          );
        }
        // No se vincula un proveedor nuevo a una cuenta bloqueada.
        assertNotBanned(byEmail);
        return this.prisma.user.update({
          where: { id: byEmail.id },
          data: providerKey,
        });
      }
    }

    const data: Prisma.UserCreateInput = {
      ...providerKey,
      email: verifiedEmail,
      displayName: identity.name ?? verifiedEmail?.split('@')[0] ?? 'Jugador',
      role: UserRole.JUGADOR,
      origin: UserOrigin.SELF,
      verified: Boolean(verifiedEmail),
    };
    return this.prisma.user.create({ data });
  }

  private async issueSession(user: User): Promise<AuthResponseDto> {
    assertNotBanned(user);
    const payload: AuthPayload = { sub: user.id, role: user.role };
    const [accessToken, refreshToken] = await Promise.all([
      this.jwt.signAsync(payload),
      this.refreshTokens.issue(user.id),
      this.prisma.user.update({
        where: { id: user.id },
        data: { lastLoginAt: new Date() },
        select: { id: true },
      }),
    ]);
    return { accessToken, refreshToken, user: toAuthUser(user) };
  }
}

function toAuthUser(user: User): AuthUserDto {
  return {
    id: user.id,
    displayName: user.displayName,
    role: user.role,
    mfaEnabled: user.mfaEnabled,
  };
}
