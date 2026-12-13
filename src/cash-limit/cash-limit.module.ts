import { Module } from '@nestjs/common';
import { BusinessesModule } from '../businesses/businesses.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { CashLimitController } from './cash-limit.controller.js';
import { CashLimitService } from './cash-limit.service.js';

@Module({
  imports: [BusinessesModule, NotificationsModule],
  controllers: [CashLimitController],
  providers: [CashLimitService],
  exports: [CashLimitService],
})
export class CashLimitModule {}
