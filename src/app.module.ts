import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ServeStaticModule } from '@nestjs/serve-static';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { join, sep } from 'node:path';
import { AccountModule } from './account/account.module.js';
import { AdminModule } from './admin/admin.module.js';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { AccountStatusModule } from './common/auth/account-status.module.js';
import { BusinessDashboardModule } from './business-dashboard/business-dashboard.module.js';
import { BusinessesModule } from './businesses/businesses.module.js';
import { CatalogsModule } from './catalogs/catalogs.module.js';
import { validateEnv } from './config/env.validation.js';
import { CourtsModule } from './courts/courts.module.js';
import { CustomersModule } from './customers/customers.module.js';
import { HealthController } from './health/health.controller.js';
import { OnlineBookingModule } from './online-booking/online-booking.module.js';
import { PaymentsModule } from './payments/payments.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { RefundsModule } from './refunds/refunds.module.js';
import { CouponsModule } from './coupons/coupons.module.js';
import { SalesModule } from './sales/sales.module.js';
import { CashLimitModule } from './cash-limit/cash-limit.module.js';
import { CashModule } from './cash/cash.module.js';
import { CashRegistersModule } from './cash-registers/cash-registers.module.js';
import { EmployeesModule } from './employees/employees.module.js';
import { InventoryModule } from './inventory/inventory.module.js';
import { ReservationsModule } from './reservations/reservations.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { SecurityModule } from './security/security.module.js';
import { StorageModule } from './storage/storage.module.js';

const STATIC_OPTIONS = {
  etag: false,
  lastModified: false,
  setHeaders: (
    res: { setHeader: (k: string, v: string) => void },
    path: string,
  ) => {
    res.setHeader(
      'Cache-Control',
      path.includes(`${sep}assets${sep}`)
        ? 'public, max-age=31536000, immutable'
        : 'no-store',
    );
  },
};

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    // Límite global por IP (en memoria: la API corre como proceso único en el
    // VPS, sin varias instancias que necesiten compartir el contador). Los
    // endpoints sensibles (login, registro) bajan este límite con @Throttle().
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 60 }]),
    // Panel de super admin (public/admin → /admin), web de reservas para
    // jugadores (public/reservar → /reservar) y landing (raíz de public/ → /),
    // compilados con Vite.
    // En Vercel los archivos tienen la fecha fija, así que el ETag de index.html no
    // cambia entre despliegues y el navegador se quedaría con uno viejo (304) que
    // apunta a un JS que ya no existe. Por eso lo que no está en assets/ va con
    // no-store; los de assets/ llevan hash en el nombre y se guardan para siempre.
    ServeStaticModule.forRoot(
      ...['admin', 'reservar'].map((app) => ({
        rootPath: join(process.cwd(), 'public', app),
        serveRoot: `/${app}`,
        serveStaticOptions: STATIC_OPTIONS,
      })),
      // La landing va al final para no tapar /admin ni /reservar. renderPath '/'
      // devuelve index.html solo en la raíz: una ruta inexistente sigue dando 404.
      {
        rootPath: join(process.cwd(), 'public'),
        renderPath: '/',
        exclude: ['/api/{*path}'],
        serveStaticOptions: STATIC_OPTIONS,
      },
    ),
    PrismaModule,
    AccountStatusModule,
    AuditModule,
    StorageModule,
    AuthModule,
    BusinessesModule,
    CourtsModule,
    ReservationsModule,
    CustomersModule,
    RefundsModule,
    BusinessDashboardModule,
    OnlineBookingModule,
    PaymentsModule,
    SalesModule,
    CouponsModule,
    CashModule,
    CashLimitModule,
    CashRegistersModule,
    EmployeesModule,
    InventoryModule,
    AccountModule,
    CatalogsModule,
    AdminModule,
    NotificationsModule,
    SecurityModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
