import {
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { JwtService } from '@nestjs/jwt';
import { UserRole } from '../../generated/prisma/enums.js';
import {
  ACCOUNT_BANNED_CODE,
  BannedUsersService,
} from './banned-users.service.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import { NoImpersonation } from './no-impersonation.decorator.js';
import { Public } from './public.decorator.js';

describe('JwtAuthGuard', () => {
  const jwt = { verifyAsync: vi.fn() };
  const accounts = { getAccount: vi.fn() };
  const guard = new JwtAuthGuard(
    jwt as unknown as JwtService,
    new Reflector(),
    accounts as unknown as BannedUsersService,
  );

  beforeEach(() => {
    jwt.verifyAsync
      .mockReset()
      .mockResolvedValue({ sub: 'u-1', role: UserRole.JUGADOR });
    accounts.getAccount
      .mockReset()
      .mockResolvedValue({ role: UserRole.JUGADOR, bannedAt: null });
  });

  function context(
    authorization?: string,
    handler: () => void = () => undefined,
  ) {
    const request: { headers: { authorization?: string }; user?: unknown } = {
      headers: { authorization },
    };
    const ctx = {
      switchToHttp: () => ({ getRequest: () => request }),
      getHandler: () => handler,
      getClass: () => class {},
    } as unknown as ExecutionContext;
    return { ctx, request };
  }

  it('deja pasar a una cuenta activa y deja su usuario en la petición', async () => {
    const { ctx, request } = context('Bearer token-bueno');

    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(request.user).toEqual({ sub: 'u-1', role: UserRole.JUGADOR });
    expect(accounts.getAccount).toHaveBeenCalledWith('u-1');
  });

  it('corta a una cuenta bloqueada aunque su token siga vigente', async () => {
    accounts.getAccount.mockResolvedValue({
      role: UserRole.JUGADOR,
      bannedAt: new Date(),
    });
    const { ctx } = context('Bearer token-bueno');

    const error = await guard.canActivate(ctx).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ForbiddenException);
    expect((error as ForbiddenException).getResponse()).toMatchObject({
      code: ACCOUNT_BANNED_CODE,
    });
  });

  it('rechaza un token cuyo sub no existe en la BD (UUID inventado)', async () => {
    accounts.getAccount.mockResolvedValue(null);
    const { ctx } = context('Bearer token-forjado');

    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('rechaza un token cuyo role ya no coincide con el de la cuenta (escalación)', async () => {
    jwt.verifyAsync.mockResolvedValue({
      sub: 'u-1',
      role: UserRole.SUPER_ADMIN,
    });
    accounts.getAccount.mockResolvedValue({
      role: UserRole.JUGADOR,
      bannedAt: null,
    });
    const { ctx } = context('Bearer token-con-role-manipulado');

    await expect(guard.canActivate(ctx)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('sin token o con token inválido responde 401, sin consultar la cuenta', async () => {
    await expect(guard.canActivate(context().ctx)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    jwt.verifyAsync.mockRejectedValue(new Error('expirado'));
    await expect(
      guard.canActivate(context('Bearer malo').ctx),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(accounts.getAccount).not.toHaveBeenCalled();
  });

  it('los endpoints públicos no piden token ni consultan la cuenta', async () => {
    class Controller {
      @Public()
      login() {}
    }
    await expect(
      guard.canActivate(context(undefined, Controller.prototype.login).ctx),
    ).resolves.toBe(true);
    expect(accounts.getAccount).not.toHaveBeenCalled();
  });

  describe('acceso de soporte (token con imp)', () => {
    const support = {
      sub: 'neg-1',
      role: UserRole.ADMIN_NEGOCIO,
      imp: 'adm-1',
    };

    beforeEach(() => {
      jwt.verifyAsync.mockResolvedValue(support);
      accounts.getAccount.mockImplementation((id: string) =>
        Promise.resolve(
          id === 'adm-1'
            ? { role: UserRole.SUPER_ADMIN, bannedAt: null }
            : { role: UserRole.ADMIN_NEGOCIO, bannedAt: null },
        ),
      );
    });

    it('deja pasar mientras quien entró siga siendo super admin', async () => {
      const { ctx, request } = context('Bearer soporte');
      await expect(guard.canActivate(ctx)).resolves.toBe(true);
      expect(request.user).toEqual(support);
    });

    it('lo corta si el admin ya no existe, está bloqueado o dejó de ser super admin', async () => {
      for (const admin of [
        null,
        { role: UserRole.SUPER_ADMIN, bannedAt: new Date() },
        { role: UserRole.ADMIN_NEGOCIO, bannedAt: null },
      ]) {
        accounts.getAccount.mockImplementation((id: string) =>
          Promise.resolve(
            id === 'adm-1'
              ? admin
              : { role: UserRole.ADMIN_NEGOCIO, bannedAt: null },
          ),
        );
        await expect(
          guard.canActivate(context('Bearer soporte').ctx),
        ).rejects.toBeInstanceOf(UnauthorizedException);
      }
    });

    it('no puede usar los endpoints marcados con NoImpersonation', async () => {
      class Controller {
        @NoImpersonation()
        changePassword() {}
      }
      await expect(
        guard.canActivate(
          context('Bearer soporte', Controller.prototype.changePassword).ctx,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('un token normal sí usa los endpoints marcados', async () => {
      jwt.verifyAsync.mockResolvedValue({
        sub: 'neg-1',
        role: UserRole.ADMIN_NEGOCIO,
      });
      class Controller {
        @NoImpersonation()
        changePassword() {}
      }
      await expect(
        guard.canActivate(
          context('Bearer normal', Controller.prototype.changePassword).ctx,
        ),
      ).resolves.toBe(true);
    });
  });
});
