import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthPayload } from '../common/auth/auth-payload.js';
import { CurrentUser } from '../common/auth/current-user.decorator.js';
import { Roles } from '../common/auth/roles.decorator.js';
import type { Page } from '../common/dto/page.dto.js';
import { UserRole } from '../generated/prisma/enums.js';
import {
  InventoryDto,
  InventoryReportQueryDto,
  InventoryValuationDto,
  InventoryVariationDto,
  InventoryVariationQueryDto,
  StockAdjustmentDto,
  StockEntryDto,
  StockMovementDto,
  StockMovementsQueryDto,
} from './dto/inventory.dto.js';
import {
  InventoryImportPreviewDto,
  InventoryImportResultDto,
} from './import/inventory-import.dto.js';
import { IMPORT_MAX_BYTES } from './import/inventory-import.model.js';
import {
  InventoryImportService,
  type UploadedSheet,
} from './import/inventory-import.service.js';
import { InventoryReportService } from './report/inventory-report.service.js';
import { InventoryService } from './inventory.service.js';

@ApiTags('business / inventory')
@ApiBearerAuth()
@Roles([UserRole.ADMIN_NEGOCIO])
@Controller('business/inventory')
export class InventoryController {
  constructor(
    private readonly inventoryService: InventoryService,
    private readonly reportService: InventoryReportService,
    private readonly importService: InventoryImportService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Existencias de los productos y alertas' })
  overview(@CurrentUser() user: AuthPayload): Promise<InventoryDto> {
    return this.inventoryService.overview(user.sub);
  }

  @Post('entries')
  @ApiOperation({ summary: 'Entrada de mercancía (suma al stock)' })
  addEntry(
    @CurrentUser() user: AuthPayload,
    @Body() dto: StockEntryDto,
  ): Promise<StockMovementDto> {
    return this.inventoryService.addEntry(user.sub, dto);
  }

  @Post('adjustments')
  @ApiOperation({
    summary: 'Ajuste por conteo físico (deja el stock en ese valor)',
  })
  adjust(
    @CurrentUser() user: AuthPayload,
    @Body() dto: StockAdjustmentDto,
  ): Promise<StockMovementDto> {
    return this.inventoryService.adjust(user.sub, dto);
  }

  @Get('variation')
  @ApiOperation({
    summary: 'Variación de existencias por producto en un rango de fechas',
  })
  variation(
    @CurrentUser() user: AuthPayload,
    @Query() query: InventoryVariationQueryDto,
  ): Promise<InventoryVariationDto> {
    return this.inventoryService.variation(user.sub, query);
  }

  @Get('valuation')
  @ApiOperation({
    summary: 'Valorización del inventario: costo y venta por producto',
  })
  valuation(@CurrentUser() user: AuthPayload): Promise<InventoryValuationDto> {
    return this.inventoryService.valuation(user.sub);
  }

  @Get('report')
  @ApiOperation({
    summary:
      'Descarga el informe de saldo o de valoración del inventario (PDF o Excel)',
  })
  @ApiProduces(
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  )
  async report(
    @CurrentUser() user: AuthPayload,
    @Query() query: InventoryReportQueryDto,
  ): Promise<StreamableFile> {
    const file = await this.reportService.generate(user.sub, query);
    return new StreamableFile(file.buffer, {
      type: file.contentType,
      disposition: `attachment; filename="${file.filename}"`,
    });
  }

  @Get('import/template')
  @ApiOperation({
    summary:
      'Plantilla de Excel para cargar productos nuevos (con listas de unidades y categorías)',
  })
  @ApiProduces(
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  )
  async importTemplate(): Promise<StreamableFile> {
    return new StreamableFile(await this.importService.template(), {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: 'attachment; filename="plantilla-inventario-mi-cancha.xlsx"',
    });
  }

  @Post('import/preview')
  @ApiOperation({
    summary:
      'Revisa un Excel de productos nuevos sin guardar nada: filas válidas y errores',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  // Más de 2 MB → 413 (multer corta la subida sin leerla completa).
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: IMPORT_MAX_BYTES } }),
  )
  importPreview(
    @CurrentUser() user: AuthPayload,
    @UploadedFile() file: UploadedSheet | undefined,
  ): Promise<InventoryImportPreviewDto> {
    return this.importService.preview(user.sub, file);
  }

  @Post('import')
  @ApiOperation({
    summary:
      'Crea los productos nuevos de un Excel; lo que trae cantidad entra como entrada de mercancía. Todo o nada',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: IMPORT_MAX_BYTES } }),
  )
  importProducts(
    @CurrentUser() user: AuthPayload,
    @UploadedFile() file: UploadedSheet | undefined,
  ): Promise<InventoryImportResultDto> {
    return this.importService.commit(user.sub, file);
  }

  @Get('movements')
  @ApiOperation({ summary: 'Historial de existencias (más recientes primero)' })
  movements(
    @CurrentUser() user: AuthPayload,
    @Query() query: StockMovementsQueryDto,
  ): Promise<Page<StockMovementDto>> {
    return this.inventoryService.movements(user.sub, query);
  }
}
