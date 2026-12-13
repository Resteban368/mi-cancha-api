import { Module } from '@nestjs/common';
import { BusinessesModule } from '../businesses/businesses.module.js';
import { CashLimitModule } from '../cash-limit/cash-limit.module.js';
import { CashRegistersModule } from '../cash-registers/cash-registers.module.js';
import { CatalogsModule } from '../catalogs/catalogs.module.js';
import { PaymentsController } from './payments.controller.js';
import { PaymentsService } from './payments.service.js';
import { PaymentsReportService } from './report/payments-report.service.js';

@Module({
  imports: [
    BusinessesModule,
    CatalogsModule,
    CashRegistersModule,
    CashLimitModule,
  ],
  controllers: [PaymentsController],
  providers: [PaymentsService, PaymentsReportService],
})
export class PaymentsModule {}
