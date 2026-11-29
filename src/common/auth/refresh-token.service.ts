import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service.js';

/** Días que dura un refresh token si no se fija REFRESH_TOKEN_DAYS. */
export const DEFAULT_REFRESH_TOKEN_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Refresh tokens (D13): el access token dura poco (JWT_EXPIRES_IN) y este
 * token opaco, de un solo uso, permite renovarlo sin pedir contraseña de
 * nuevo. Solo se guarda su hash (como los códigos OTP): si la BD se filtra,
 * no sirve para abrir sesiones.
 */
@Injectable()
export class RefreshTokenService {
  private readonly ttlMs: number;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    const days =
      config.get<number>('REFRESH_TOKEN_DAYS') ?? DEFAULT_REFRESH_TOKEN_DAYS;
    this.ttlMs = days * DAY_MS;
  }

  /** Crea un refresh token nuevo para el usuario; devuelve el valor sin hashear. */
  async issue(userId: string, now = new Date()): Promise<string> {
    const token = randomUUID();
    await this.prisma.refreshToken.create({
      data: {
        userId,
        tokenHash: hash(token),
        expiresAt: new Date(now.getTime() + this.ttlMs),
      },
    });
    return token;
  }

  /**
   * Consume el token (rotación: de un solo uso) y devuelve el userId si era
   * válido y no había vencido, o null si no (sin decir cuál de las dos cosas
   * pasó). El delete por la clave única es atómico: si dos renovaciones
   * llegan a la vez con el mismo token, solo una lo consigue.
   */
  async consume(token: string, now = new Date()): Promise<string | null> {
    let deleted;
    try {
      deleted = await this.prisma.refreshToken.delete({
        where: { tokenHash: hash(token) },
      });
    } catch {
      return null;
    }
    return deleted.expiresAt > now ? deleted.userId : null;
  }

  /** Revoca un token puntual (logout). */
  async revoke(token: string): Promise<void> {
    await this.prisma.refreshToken.deleteMany({
      where: { tokenHash: hash(token) },
    });
  }

  /** Revoca TODOS los refresh tokens del usuario (cambio de contraseña, bloqueo). */
  async revokeAllForUser(userId: string): Promise<void> {
    await this.prisma.refreshToken.deleteMany({ where: { userId } });
  }
}

function hash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
