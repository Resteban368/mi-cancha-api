import { Module } from '@nestjs/common';
import { BusinessesModule } from '../businesses/businesses.module.js';
import { StockCountController } from './count/stock-count.controller.js';
import { StockCountService } from './count/stock-count.service.js';
import { PurchaseOrderController } from './purchase/purchase-order.controller.js';
import { PurchaseOrderService } from './purchase/purchase-order.service.js';
import { InventoryController } from './inventory.controller.js';
import { InventoryImportService } from './import/inventory-import.service.js';
import { InventoryReportService } from './report/inventory-report.service.js';
import { InventoryService } from './inventory.service.js';

@Module({
  imports: [BusinessesModule],
  controllers: [
    InventoryController,
    StockCountController,
    PurchaseOrderController,
  ],
  providers: [
    InventoryService,
    InventoryReportService,
    InventoryImportService,
    StockCountService,
    PurchaseOrderService,
  ],
})
export class InventoryModule {}
