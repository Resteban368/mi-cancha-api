import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../common/auth/roles.decorator.js';
import { UserRole } from '../generated/prisma/enums.js';
import { CatalogsService } from './catalogs.service.js';
import {
  AdminAmenityDto,
  AdminCourtSurfaceDto,
  AdminPaymentMethodDto,
  AmenityDto,
  CourtSurfaceDto,
  CreateAmenityDto,
  CreateCourtSurfaceDto,
  CreatePaymentMethodDto,
  PaymentMethodDto,
  UpdateAmenityDto,
  UpdateCourtSurfaceDto,
  UpdatePaymentMethodDto,
  AdminPresentationUnitDto,
  CreatePresentationUnitDto,
  PresentationUnitDto,
  UpdatePresentationUnitDto,
} from './dto/catalog.dto.js';

@ApiTags('admin / catalogs')
@ApiBearerAuth()
@Roles([UserRole.SUPER_ADMIN])
@Controller('admin/catalogs')
export class AdminCatalogsController {
  constructor(private readonly catalogsService: CatalogsService) {}

  @Get('amenities')
  @ApiOperation({ summary: 'Servicios (incluye inactivos y uso)' })
  findAmenities(): Promise<AdminAmenityDto[]> {
    return this.catalogsService.findAllAmenities();
  }

  @Post('amenities')
  @ApiOperation({ summary: 'Crear un servicio' })
  createAmenity(@Body() dto: CreateAmenityDto): Promise<AmenityDto> {
    return this.catalogsService.createAmenity(dto);
  }

  @Patch('amenities/:id')
  @ApiOperation({ summary: 'Editar o (des)activar un servicio' })
  updateAmenity(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAmenityDto,
  ): Promise<AmenityDto> {
    return this.catalogsService.updateAmenity(id, dto);
  }

  @Get('payment-methods')
  @ApiOperation({ summary: 'Métodos de pago (incluye inactivos y uso)' })
  findPaymentMethods(): Promise<AdminPaymentMethodDto[]> {
    return this.catalogsService.findAllPaymentMethods();
  }

  @Post('payment-methods')
  @ApiOperation({ summary: 'Crear un método de pago' })
  createPaymentMethod(
    @Body() dto: CreatePaymentMethodDto,
  ): Promise<PaymentMethodDto> {
    return this.catalogsService.createPaymentMethod(dto);
  }

  @Patch('payment-methods/:id')
  @ApiOperation({ summary: 'Editar o (des)activar un método de pago' })
  updatePaymentMethod(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePaymentMethodDto,
  ): Promise<PaymentMethodDto> {
    return this.catalogsService.updatePaymentMethod(id, dto);
  }

  @Get('court-surfaces')
  @ApiOperation({ summary: 'Superficies de cancha (incluye inactivas y uso)' })
  findCourtSurfaces(): Promise<AdminCourtSurfaceDto[]> {
    return this.catalogsService.findAllCourtSurfaces();
  }

  @Post('court-surfaces')
  @ApiOperation({ summary: 'Crear una superficie de cancha' })
  createCourtSurface(
    @Body() dto: CreateCourtSurfaceDto,
  ): Promise<CourtSurfaceDto> {
    return this.catalogsService.createCourtSurface(dto);
  }

  @Patch('court-surfaces/:id')
  @ApiOperation({ summary: 'Editar o (des)activar una superficie de cancha' })
  updateCourtSurface(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCourtSurfaceDto,
  ): Promise<CourtSurfaceDto> {
    return this.catalogsService.updateCourtSurface(id, dto);
  }

  @Get('presentation-units')
  @ApiOperation({
    summary: 'Unidades de presentación de productos (incluye inactivas y uso)',
  })
  findPresentationUnits(): Promise<AdminPresentationUnitDto[]> {
    return this.catalogsService.findAllPresentationUnits();
  }

  @Post('presentation-units')
  @ApiOperation({ summary: 'Crear una unidad de presentación' })
  createPresentationUnit(
    @Body() dto: CreatePresentationUnitDto,
  ): Promise<PresentationUnitDto> {
    return this.catalogsService.createPresentationUnit(dto);
  }

  @Patch('presentation-units/:id')
  @ApiOperation({ summary: 'Editar o (des)activar una unidad de presentación' })
  updatePresentationUnit(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePresentationUnitDto,
  ): Promise<PresentationUnitDto> {
    return this.catalogsService.updatePresentationUnit(id, dto);
  }
}
