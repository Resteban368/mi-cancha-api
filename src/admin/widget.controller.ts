import {
  Controller,
  Get,
  Header,
  Headers,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { timingSafeEqual } from 'node:crypto';
import { Public } from '../common/auth/public.decorator.js';
import { WidgetStatsDto, WidgetStatsService } from './widget-stats.service.js';

/** Compara en tiempo constante (sin filtrar la clave por el tiempo de respuesta). */
export function sameKey(given: string | undefined, expected: string): boolean {
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** WIDGET_API_KEY admite varias claves separadas por coma, para rotarla sin cortar el widget. */
export function validKey(given: string | undefined, configured: string) {
  return configured
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean)
    .reduce((ok, k) => sameKey(given, k) || ok, false);
}

/**
 * Datos del widget del iPhone del dueño de la plataforma. Es público (el widget no puede
 * iniciar sesión) y se protege con una clave en `x-widget-key`. Sin la variable, o con una
 * clave mala, responde 404 igual: no revela que el endpoint existe.
 */
@ApiExcludeController()
@Controller('widget')
export class WidgetController {
  constructor(
    private readonly stats: WidgetStatsService,
    private readonly config: ConfigService,
  ) {}

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Header('Cache-Control', 'private, max-age=60')
  @Get('stats')
  getStats(@Headers('x-widget-key') key?: string): Promise<WidgetStatsDto> {
    const expected = this.config.get<string>('WIDGET_API_KEY');
    if (!expected || !validKey(key, expected)) throw new NotFoundException();
    return this.stats.getStats();
  }
}
