import { Module } from '@nestjs/common';
import { BusinessesModule } from '../businesses/businesses.module.js';
import { CashLimitModule } from '../cash-limit/cash-limit.module.js';
import { CashRegistersModule } from '../cash-registers/cash-registers.module.js';
import { CatalogsModule } from '../catalogs/catalogs.module.js';
import { ProductsController, SalesController } from './sales.controller.js';
import { SalesService } from './sales.service.js';

@Module({
  imports: [BusinessesModule, CatalogsModule, CashRegistersModule, CashLimitModule],
  controllers: [ProductsController, SalesController],
  providers: [SalesService],
})
export class SalesModule {}
