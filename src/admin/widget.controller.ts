import { Controller, Get, Header } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../common/auth/public.decorator.js';
import { WidgetStatsDto, WidgetStatsService } from './widget-stats.service.js';

/**
 * Datos del widget del iPhone del dueño de la plataforma. Es público a propósito (el widget no
 * puede iniciar sesión ni guarda clave): lo protegen el límite de peticiones y el caché de 60 s.
 * Ojo: expone conteos y nombres de negocios a quien conozca la URL.
 */
@ApiExcludeController()
@Controller('widget')
export class WidgetController {
  constructor(private readonly stats: WidgetStatsService) {}

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Header('Cache-Control', 'private, max-age=60')
  @Get('stats')
  getStats(): Promise<WidgetStatsDto> {
    return this.stats.getStats();
  }
}
