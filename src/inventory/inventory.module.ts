import { Module } from '@nestjs/common';
import { BusinessesModule } from '../businesses/businesses.module.js';
import { InventoryController } from './inventory.controller.js';
import { InventoryImportService } from './import/inventory-import.service.js';
import { InventoryReportService } from './report/inventory-report.service.js';
import { InventoryService } from './inventory.service.js';

@Module({
  imports: [BusinessesModule],
  controllers: [InventoryController],
  providers: [InventoryService, InventoryReportService, InventoryImportService],
})
export class InventoryModule {}
