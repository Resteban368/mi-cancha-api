import { INestApplication, ValidationPipe } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { wwwRedirect } from './common/www-redirect.js';
import { PrismaExceptionFilter } from './common/filters/prisma-exception.filter.js';

export const API_PREFIX = 'api/v1';

/** Configuración compartida por main.ts y las pruebas e2e. */
export function setupApp(app: INestApplication): void {
  // Antes que los archivos estáticos, que se registran al iniciar la app.
  app.use(wwwRedirect);
  app.setGlobalPrefix(API_PREFIX);
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  const { httpAdapter } = app.get(HttpAdapterHost);
  app.useGlobalFilters(new PrismaExceptionFilter(httpAdapter));
  // Dirección antigua que Google todavía tiene indexada (en Vercel la redirige vercel.json).
  httpAdapter.get(
    '/politica-de-datos',
    (_req: unknown, res: { redirect(status: number, url: string): void }) =>
      res.redirect(301, '/privacidad/'),
  );
  app.enableShutdownHooks();
}
