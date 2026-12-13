import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthPayload } from '../common/auth/auth-payload.js';
import { CurrentUser } from '../common/auth/current-user.decorator.js';
import { Roles } from '../common/auth/roles.decorator.js';
import { NoImpersonation } from '../common/auth/no-impersonation.decorator.js';
import { Public } from '../common/auth/public.decorator.js';
import { UserRole } from '../generated/prisma/enums.js';
import { AuthService } from './auth.service.js';
import {
  AppleSignInDto,
  AuthResponseDto,
  AuthUserDto,
  ChangePasswordDto,
  GoogleSignInDto,
  LoginDto,
  MfaCodeDto,
  MfaConfirmResponseDto,
  MfaDisableDto,
  MfaLoginDto,
  MfaRequiredDto,
  MfaSetupResponseDto,
  RefreshTokenDto,
  RegisterBusinessAdminDto,
  SignupBusinessDto,
} from './dto/auth.dto.js';
import { MfaService } from './mfa.service.js';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly mfaService: MfaService,
  ) {}

  @Public()
  @Post('business/register')
  @Throttle({ default: { limit: 5, ttl: 3_600_000 } }) // 5 registros/hora por IP
  @ApiOperation({ summary: 'Registrar un administrador de negocio' })
  register(@Body() dto: RegisterBusinessAdminDto): Promise<AuthResponseDto> {
    return this.authService.registerBusinessAdmin(dto);
  }

  @Public()
  @Post('business/signup')
  @Throttle({ default: { limit: 5, ttl: 3_600_000 } }) // 5 negocios/hora por IP
  @ApiOperation({
    summary:
      'Registrar un negocio nuevo con 15 días de prueba (crea cuenta, negocio y suscripción «Prueba»)',
  })
  signup(@Body() dto: SignupBusinessDto): Promise<AuthResponseDto> {
    return this.authService.signupBusiness(dto);
  }

  @Public()
  @Post('business/login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } }) // 5 intentos/min por IP: corta brute force
  @ApiOperation({
    summary:
      'Iniciar sesión como negocio (email y contraseña); si la cuenta tiene MFA, responde mfaRequired en vez de los tokens',
  })
  login(@Body() dto: LoginDto): Promise<AuthResponseDto | MfaRequiredDto> {
    return this.authService.loginBusiness(dto);
  }

  /** Segundo paso del login si la cuenta tiene MFA (D16, solo SUPER_ADMIN por ahora). */
  @Public()
  @Post('mfa/login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Completa el login con el código TOTP o de recuperación',
  })
  loginMfa(@Body() dto: MfaLoginDto): Promise<AuthResponseDto> {
    return this.authService.loginMfa(dto);
  }

  @Public()
  @Post('google')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Iniciar sesión como jugador con Google' })
  google(@Body() dto: GoogleSignInDto): Promise<AuthResponseDto> {
    return this.authService.signInWithGoogle(dto);
  }

  @Public()
  @Post('apple')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Iniciar sesión como jugador con Apple' })
  apple(@Body() dto: AppleSignInDto): Promise<AuthResponseDto> {
    return this.authService.signInWithApple(dto);
  }

  /**
   * Renueva la sesión (negocio o jugador: el token no dice cuál, el guard
   * verifica el rol real contra la BD). El refresh token es de un solo uso.
   */
  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Renovar el access token con el refresh token' })
  refresh(@Body() dto: RefreshTokenDto): Promise<AuthResponseDto> {
    return this.authService.refresh(dto);
  }

  /** No exige el access token: puede llamarse aunque ya haya vencido. */
  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Cerrar sesión: revoca el refresh token' })
  logout(@Body() dto: RefreshTokenDto): Promise<void> {
    return this.authService.logout(dto);
  }

  @Put('password')
  @NoImpersonation()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @Roles([UserRole.ADMIN_NEGOCIO, UserRole.SUPER_ADMIN])
  @ApiOperation({
    summary:
      'Cambiar la contraseña del negocio (pide la actual y la nueva; 400 si la actual no coincide)',
  })
  changePassword(
    @CurrentUser() user: AuthPayload,
    @Body() dto: ChangePasswordDto,
  ): Promise<void> {
    return this.authService.changePassword(user.sub, dto);
  }

  @Get('me')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Usuario autenticado' })
  me(@CurrentUser() user: AuthPayload): Promise<AuthUserDto> {
    return this.authService.me(user.sub);
  }

  /** Genera un secreto TOTP y su QR; no activa MFA hasta confirmarlo con el primer código. */
  @Post('mfa/setup')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @Roles([UserRole.SUPER_ADMIN])
  @ApiOperation({ summary: 'Empezar a activar MFA: genera el secreto y el QR' })
  mfaSetup(@CurrentUser() user: AuthPayload): Promise<MfaSetupResponseDto> {
    return this.mfaService.setup(user.sub);
  }

  /** Activa MFA con el primer código y entrega los códigos de recuperación (una sola vez). */
  @Post('mfa/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @Roles([UserRole.SUPER_ADMIN])
  @ApiOperation({
    summary: 'Confirmar y activar MFA con el primer código del authenticator',
  })
  mfaConfirm(
    @CurrentUser() user: AuthPayload,
    @Body() dto: MfaCodeDto,
  ): Promise<MfaConfirmResponseDto> {
    return this.mfaService.confirm(user.sub, dto.code);
  }

  @Post('mfa/disable')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @Roles([UserRole.SUPER_ADMIN])
  @ApiOperation({
    summary: 'Desactivar MFA (pide un código TOTP o de recuperación vigente)',
  })
  mfaDisable(
    @CurrentUser() user: AuthPayload,
    @Body() dto: MfaDisableDto,
  ): Promise<void> {
    return this.mfaService.disable(user.sub, dto.code);
  }
}
