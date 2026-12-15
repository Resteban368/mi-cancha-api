import {
  Controller,
  Get,
  Headers,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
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

/**
 * Datos del widget del iPhone del dueño de la plataforma. Es público (el widget no puede
 * iniciar sesión) y se protege con una clave fija en `x-widget-key`; sin WIDGET_API_KEY
 * configurada el endpoint no existe.
 */
@ApiExcludeController()
@Controller('widget')
export class WidgetController {
  constructor(
    private readonly stats: WidgetStatsService,
    private readonly config: ConfigService,
  ) {}

  @Public()
  @Get('stats')
  getStats(@Headers('x-widget-key') key?: string): Promise<WidgetStatsDto> {
    const expected = this.config.get<string>('WIDGET_API_KEY');
    if (!expected) throw new NotFoundException();
    if (!sameKey(key, expected)) throw new UnauthorizedException();
    return this.stats.getStats();
  }
}
