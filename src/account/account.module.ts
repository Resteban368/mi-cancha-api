import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { AccountController } from './account.controller.js';
import { AccountService } from './account.service.js';

@Module({
  imports: [NotificationsModule],
  controllers: [AccountController],
  providers: [AccountService],
})
export class AccountModule {}
