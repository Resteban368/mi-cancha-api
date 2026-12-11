import { Module } from '@nestjs/common';
import { BusinessesModule } from '../businesses/businesses.module.js';
import { CatalogsModule } from '../catalogs/catalogs.module.js';
import { EmployeesModule } from '../employees/employees.module.js';
import { CashRegistersController } from './cash-registers.controller.js';
import { CashRegistersService } from './cash-registers.service.js';

@Module({
  imports: [BusinessesModule, CatalogsModule, EmployeesModule],
  controllers: [CashRegistersController],
  providers: [CashRegistersService],
  exports: [CashRegistersService],
})
export class CashRegistersModule {}
