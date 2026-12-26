import { Module } from '@nestjs/common';
import { BusinessesModule } from '../businesses/businesses.module.js';
import { CourtsModule } from '../courts/courts.module.js';
import { CustomersModule } from '../customers/customers.module.js';
import { RefundsModule } from '../refunds/refunds.module.js';
import { ReservationsModule } from '../reservations/reservations.module.js';
import { AdminController } from './admin.controller.js';
import { BillingController } from './billing.controller.js';
import { BusinessBillingController } from './business-billing.controller.js';
import { BillingService } from './billing.service.js';
import { ClientsService } from './clients.service.js';
import { DashboardService } from './dashboard.service.js';
import { ImpersonationController } from './impersonation.controller.js';
import { ImpersonationService } from './impersonation.service.js';
import { PlansService } from './plans.service.js';
import { UsersService } from './users.service.js';
import { WidgetController } from './widget.controller.js';
import { WidgetStatsService } from './widget-stats.service.js';

@Module({
  imports: [
    BusinessesModule,
    CourtsModule,
    ReservationsModule,
    CustomersModule,
    RefundsModule,
  ],
  controllers: [
    AdminController,
    BillingController,
    BusinessBillingController,
    ImpersonationController,
    WidgetController,
  ],
  providers: [
    DashboardService,
    ClientsService,
    UsersService,
    PlansService,
    BillingService,
    ImpersonationService,
    WidgetStatsService,
  ],
})
export class AdminModule {}
