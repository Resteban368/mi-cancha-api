import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmetImport from 'helmet';
import { AppModule } from './app.module.js';
import { API_PREFIX, setupApp } from './setup-app.js';

// Según cómo compile el despliegue (ESM o CommonJS), TypeScript ve el import por
// defecto de helmet como la función o como el módulo entero (TS2349 en Vercel).
// Se toma la función de cualquiera de las dos formas.
type HelmetFn = typeof import('helmet').default;
const helmet: HelmetFn =
  typeof helmetImport === 'function'
    ? helmetImport
    : (helmetImport as unknown as { default: HelmetFn }).default;

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = app.get(ConfigService);
  const isProduction = config.get<string>('NODE_ENV') === 'production';
  setupApp(app);
  // Detrás del proxy de EasyPanel (un salto) la IP del cliente llega en x-forwarded-for; sin
  // esto el límite de peticiones (@Throttle) ve la IP del proxy y todos comparten el contador.
  app.getHttpAdapter().getInstance().set('trust proxy', 1);

  // Headers de seguridad (clickjacking, MIME sniffing, referrer, etc.). La
  // Content-Security-Policy solo aplica en producción: en dev bloquearía los
  // scripts inline de Swagger UI (/docs, deshabilitado en producción).
  app.use(
    helmet({
      contentSecurityPolicy: isProduction
        ? {
            directives: {
              defaultSrc: ["'self'"],
              // El panel y la web de reservas llevan un pequeño script inline
              // para fijar el tema antes de pintar (evita el parpadeo).
              // Microsoft Clarity (mapa de calor y grabaciones de sesión, en
              // la landing): el tag carga desde www.clarity.ms pero ese a su
              // vez pide el script real desde scripts.clarity.ms.
              scriptSrc: [
                "'self'",
                "'unsafe-inline'",
                'https://www.clarity.ms',
                'https://scripts.clarity.ms',
              ],
              styleSrc: [
                "'self'",
                "'unsafe-inline'",
                'https://fonts.googleapis.com',
              ],
              fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
              imgSrc: ["'self'", 'data:', 'https:'],
              // La landing (micanchaapp.com / www.micanchaapp.com) es un sitio
              // estático aparte que llama a la API en app.micanchaapp.com (otro
              // origen) para el registro: departamentos, ciudades y precios.
              // *.clarity.ms recibe los eventos del tag de Clarity.
              connectSrc: [
                "'self'",
                'https://app.micanchaapp.com',
                'https://www.clarity.ms',
                'https://*.clarity.ms',
              ],
              objectSrc: ["'none'"],
              baseUri: ["'self'"],
              // Bloquea clickjacking (V07): nadie puede incrustar el panel o
              // la web de reservas en un <iframe>.
              frameAncestors: ["'none'"],
            },
          }
        : false,
      // Las imágenes (fotos de negocios/canchas) se sirven a la app Flutter y
      // a vistas previas de redes sociales (og:image) fuera del navegador.
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      crossOriginEmbedderPolicy: false,
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    }),
  );

  // El panel (/admin) y la web de reservas (/reservar) son same-origin (los
  // sirve esta misma API) y no pasan por CORS. Sin CORS_ORIGINS, ningún sitio
  // externo puede leer las respuestas desde un navegador (antes era "*" con
  // Authorization permitido: cualquier web podía hacer login, registrar
  // cuentas o leer datos autenticados cross-origin).
  const corsOrigins = config
    .get<string>('CORS_ORIGINS')
    ?.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  app.enableCors({
    origin: corsOrigins?.length ? corsOrigins : false,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    maxAge: 86_400,
  });

  if (!isProduction) {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('Mi Cancha API')
        .setDescription(
          'Backend de la app Mi Cancha: reservas de canchas deportivas',
        )
        .setVersion('1.0')
        .addBearerAuth()
        .build(),
    );
    SwaggerModule.setup('docs', app, document);
  }

  await app.listen(config.getOrThrow<number>('PORT'));
  console.log(
    `Mi Cancha API escuchando en ${await app.getUrl()}/${API_PREFIX}`,
  );
}
// Sin await de nivel superior: en Vercel el runtime importa este módulo y espera a
// que termine de cargar antes de interceptar app.listen(); con await se bloquean.
bootstrap().catch((error: unknown) => {
  console.error('No se pudo iniciar la API', error);
  process.exit(1);
});
