import { ApiProperty, OmitType, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { MAX_PRICED_COURTS } from '../../common/plan-pricing.js';

/** Máximo de meses que se pueden contratar de una vez. */
export const MAX_SUBSCRIPTION_MONTHS = 36;
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { CityRefDto } from '../../catalogs/dto/location.dto.js';
import {
  BookingLinkDto,
  BusinessPhotoDto,
} from '../../businesses/dto/business.dto.js';
import { IsBusinessName, NoMarkup } from '../../common/dto/business-name.js';
import { PageQueryDto } from '../../common/dto/page.dto.js';
import { IsStrongPassword } from '../../common/dto/password-policy.js';
import {
  CouponCardStatus,
  PaymentConcept,
  PaymentStatus,
  ReservationSource,
  ReservationStatus,
  Sport,
  UserOrigin,
  UserRole,
} from '../../generated/prisma/enums.js';

// ---------- Dashboard ----------

export class CountByLabelDto {
  label: string;
  count: number;
}

export class MonthlySignupsDto {
  /** Mes en formato YYYY-MM. */
  month: string;
  clients: number;
  players: number;
}

export class DashboardDto {
  clients: { total: number; active: number; newLast30Days: number };
  users: {
    total: number;
    superAdmins: number;
    businessAdmins: number;
    players: number;
  };
  activeCourts: number;
  reservationsLast30Days: number;
  /** Suma del precio mensual de las suscripciones activas (COP). */
  monthlyRecurringRevenue: number;
  clientsByPlan: CountByLabelDto[];
  signupsByMonth: MonthlySignupsDto[];
}

// ---------- Clientes ----------

export class CreateClientDto {
  /** Nombre del administrador del negocio. @example Andrés Gómez */
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  @NoMarkup()
  fullName: string;

  /** @example contacto@golazo.co */
  @IsEmail()
  email: string;

  /** Contraseña inicial (mín. 8, con letras y números). */
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  @IsStrongPassword()
  password: string;

  /** @example 3001234567 */
  @IsOptional()
  @IsString()
  @MaxLength(20)
  phone?: string;

  /** @example Complejo Deportivo El Golazo */
  @IsBusinessName()
  businessName: string;

  /** @example Calle 15 # 8-32 */
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  @NoMarkup()
  address: string;

  /** @example Barrio Centro */
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  @NoMarkup()
  neighborhood: string;

  /** Ciudad del negocio (GET /catalogs/departments/:id/cities); de ella sale el departamento. */
  @IsUUID()
  cityId: string;

  @IsUUID()
  planId: string;

  /** Canchas contratadas, solo en un plan por canchas (1 si no se indica). @example 3 */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_PRICED_COURTS)
  courts?: number;

  /** Meses contratados (1 a 36), solo en un plan de pago. Por defecto 1. @example 3 */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_SUBSCRIPTION_MONTHS)
  months?: number;
}

export class UpdateModulesDto {
  /** Ventas e inventario: productos, consumos, caja y stock. */
  @IsBoolean()
  sales: boolean;
}

export class ClientModulesDto {
  /** monthlyPrice es el precio de lista: solo se cobra sobre un plan de pago. */
  sales: { enabled: boolean; enabledAt: Date | null; monthlyPrice: number };
}

export class UpdateSubscriptionDto {
  @IsOptional()
  @IsUUID()
  planId?: string;

  /** Canchas contratadas, solo en un plan por canchas. @example 3 */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_PRICED_COURTS)
  courts?: number;

  /**
   * Meses contratados (1 a 36), solo en un plan de pago. Con planId asigna ese
   * plan por esos meses; sin planId renueva el actual: suma los meses a su fecha
   * de vencimiento si aún está vigente, o desde hoy si ya venció.
   * @example 3
   */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_SUBSCRIPTION_MONTHS)
  months?: number;

  /**
   * Descuento sobre el total mensual (plan + módulos). `PERCENT` (1 a 100) o
   * `AMOUNT` (COP al mes) junto con discountValue; `null` lo quita. Cambiar de
   * plan lo borra, salvo que se indique uno nuevo en la misma petición.
   */
  @ApiProperty({ enum: ['PERCENT', 'AMOUNT'], nullable: true, required: false })
  @IsOptional()
  @IsIn(['PERCENT', 'AMOUNT'])
  discountType?: 'PERCENT' | 'AMOUNT' | null;

  /** Porcentaje (1 a 100) o pesos al mes, según discountType. @example 10 */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100_000_000)
  discountValue?: number;

  /** Motivo del descuento, solo visible en el panel admin. @example Cliente fundador */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  discountReason?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class ClientDto {
  id: string;
  name: string;
  address: string;
  neighborhood: string;
  /** Ciudad y departamento; null en negocios anteriores que aún no la completan. */
  city: CityRefDto | null;
  createdAt: Date;
  owner: {
    id: string;
    fullName: string;
    email: string | null;
    phone: string | null;
  };
  /** Precio y límite ya calculados con las canchas contratadas. */
  plan: {
    id: string;
    name: string;
    monthlyPrice: number;
    courtLimit: number;
    pricedByCourts: boolean;
    isCustom: boolean;
  } | null;
  /** Lo que suma el módulo Ventas e inventario al mes; 0 si no se cobra. */
  salesModulePrice: number;
  /** Descuento aplicado al mes en COP (0 si no hay). */
  discountAmount: number;
  /** Total a pagar al mes en COP: plan + módulos − descuento. */
  totalMonthlyPrice: number;
  /** false si el cliente está suspendido (aparte de si su prueba venció: ver trialExpired). */
  subscriptionActive: boolean;
  nextPayment: Date | null;
  /** Días que le quedan al plan de pago (0 si vence hoy o está en gracia); null en la prueba. */
  planDaysLeft: number | null;
  /** Venció pero sigue operando 3 días de gracia. */
  inGrace: boolean;
  graceEndsAt: Date | null;
  /** Venció y pasó la gracia: solo consulta hasta renovar. */
  planExpired: boolean;
  /** Fin de la prueba gratuita; null si el plan es de pago. */
  trialEndsAt: Date | null;
  /** Días que le quedan de prueba (0 si vence hoy); null si no está en prueba. */
  trialDaysLeft: number | null;
  trialExpired: boolean;
  activeCourts: number;
}

export class UpdateClientDto {
  /** Ciudad del negocio (GET /catalogs/departments/:id/cities). */
  @IsOptional()
  @IsUUID()
  cityId?: string;

  @IsOptional()
  @IsBusinessName()
  name?: string;

  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  @NoMarkup()
  address?: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  @NoMarkup()
  neighborhood?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  @NoMarkup()
  description?: string;

  @IsOptional()
  latitude?: number | null;

  @IsOptional()
  longitude?: number | null;
}

export class UpdateClientOwnerDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  @NoMarkup()
  fullName?: string;

  /** Con este correo inicia sesión el responsable; no puede repetirse. */
  @IsOptional()
  @IsEmail()
  email?: string;

  /** Celular del responsable. Cadena vacía para quitarlo. */
  @IsOptional()
  @IsString()
  @MaxLength(20)
  phone?: string;
}

export class ClientPageDto {
  @ApiProperty({ type: [ClientDto] })
  items: ClientDto[];
  total: number;
  page: number;
  pageSize: number;
}

export class CatalogRefDto {
  code: string;
  name: string;
}

export class ClientOwnerDetailDto {
  id: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  verified: boolean;
  createdAt: Date;
}

export class ClientSubscriptionDto {
  /** Precio y límite ya calculados con las canchas contratadas. */
  plan: {
    id: string;
    name: string;
    monthlyPrice: number;
    courtLimit: number;
    pricedByCourts: boolean;
    isCustom: boolean;
  };
  /** Lo que suma el módulo Ventas e inventario al mes; 0 si no se cobra. */
  salesModulePrice: number;
  /** Descuento aplicado al mes en COP (0 si no hay). */
  discountAmount: number;
  /** Total a pagar al mes en COP: plan + módulos − descuento. */
  totalMonthlyPrice: number;
  @ApiProperty({ enum: ['PERCENT', 'AMOUNT'], nullable: true })
  discountType: 'PERCENT' | 'AMOUNT' | null;
  discountValue: number | null;
  discountReason: string | null;
  since: Date;
  nextPayment: Date;
  /** Meses de la última asignación o renovación; null en la prueba. */
  months: number | null;
  /** Días que le quedan al plan de pago (0 si vence hoy o está en gracia); null en la prueba. */
  planDaysLeft: number | null;
  /** Venció pero sigue operando 3 días de gracia. */
  inGrace: boolean;
  /** Hasta cuándo opera en gracia; null en la prueba. */
  graceEndsAt: Date | null;
  /** Venció y pasó la gracia: solo consulta hasta renovar. */
  planExpired: boolean;
  isActive: boolean;
  autoBilling: boolean;
}

export class ClientCourtDto {
  id: string;
  name: string;
  @ApiProperty({ enum: Sport })
  sport: Sport;
  isCovered: boolean;
  /** Código ISO 4217 de los precios. */
  currency: string;
  basePricePerHour: number;
  isActive: boolean;
  /** Tiene las 3 fotos obligatorias. */
  isComplete: boolean;
}

export class ClientStatsDto {
  reservationsTotal: number;
  reservationsLast30Days: number;
  /** Reservas confirmadas desde ahora en adelante. */
  upcomingReservations: number;
  /** Pagos aprobados en los últimos 30 días, en COP. */
  approvedRevenueLast30Days: number;
  pendingPayments: number;
}

export class ClientReservationDto {
  id: string;
  start: Date;
  end: Date;
  courtName: string;
  customerName: string;
  totalPrice: number;
  currency: string;
  @ApiProperty({ enum: ReservationStatus })
  status: ReservationStatus;
  /** BUSINESS (la hizo el negocio o el super admin) o WEB (la hizo el jugador). */
  @ApiProperty({ enum: ReservationSource })
  source: ReservationSource;
  cancellationReason: string | null;
}

export class ClientPaymentDto {
  id: string;
  receivedAt: Date;
  customerName: string;
  amount: number;
  method: string;
  @ApiProperty({ enum: PaymentConcept })
  concept: PaymentConcept;
  @ApiProperty({ enum: PaymentStatus })
  status: PaymentStatus;
}

/** Toda la información de un cliente para la ficha del panel. */
export class ClientDetailDto {
  id: string;
  name: string;
  address: string;
  neighborhood: string;
  description: string | null;
  /** URL pública de la foto de portada; null si no tiene. */
  imageUrl: string | null;
  /** Fotos del negocio (hasta 5) en orden; la primera es la portada. */
  photos: BusinessPhotoDto[];
  /** Ciudad y departamento; null si aún no la completan. */
  city: CityRefDto | null;
  /** Link de reservas del negocio y si ya está activo. */
  bookingLink: BookingLinkDto;
  latitude: number | null;
  longitude: number | null;
  amenities: CatalogRefDto[];
  createdAt: Date;
  updatedAt: Date;
  owner: ClientOwnerDetailDto;
  subscription: ClientSubscriptionDto | null;
  /** Módulos adicionales del negocio (los activa el super admin). */
  modules: ClientModulesDto;
  courts: ClientCourtDto[];
  stats: ClientStatsDto;
  /** Las 10 reservas más recientes por fecha de juego. */
  recentReservations: ClientReservationDto[];
  /** Los 10 pagos más recientes. */
  recentPayments: ClientPaymentDto[];
}

// ---------- Usuarios ----------

export const PLAYER_ACTIVITY_FILTERS = [
  'with_reservations',
  'without_reservations',
  'with_coupons',
  'with_consumptions',
  'inactive',
] as const;
export type PlayerActivityFilter = (typeof PLAYER_ACTIVITY_FILTERS)[number];

export const PLAYER_SORTS = [
  'recent',
  'reservations',
  'paid',
  'last_activity',
] as const;
export type PlayerSort = (typeof PLAYER_SORTS)[number];

export class UsersQueryDto extends PageQueryDto {
  @ApiProperty({ enum: UserRole, required: false })
  @IsOptional()
  @IsEnum(UserRole)
  role?: UserRole;

  /** true = solo cuentas bloqueadas; false = solo activas. */
  @IsOptional()
  @Transform(({ value }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  banned?: boolean;

  /** Filtra jugadores por su actividad (fuerza role=JUGADOR). */
  @ApiProperty({ enum: PLAYER_ACTIVITY_FILTERS, required: false })
  @IsOptional()
  @IsIn(PLAYER_ACTIVITY_FILTERS)
  activity?: PlayerActivityFilter;

  /** Solo jugadores creados por ellos mismos (SELF) o por un negocio (BUSINESS); fuerza role=JUGADOR. */
  @ApiProperty({ enum: UserOrigin, required: false })
  @IsOptional()
  @IsEnum(UserOrigin)
  origin?: UserOrigin;

  /** Días sin ingresar ni reservar para el filtro `inactive` (30 por defecto). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(730)
  inactiveDays: number = 30;

  /** Orden del listado; cualquiera distinto de `recent` fuerza role=JUGADOR. */
  @ApiProperty({ enum: PLAYER_SORTS, required: false })
  @IsOptional()
  @IsIn(PLAYER_SORTS)
  sort?: PlayerSort;
}

export class WipeClientDataDto {
  /** Nombre del negocio, escrito por quien confirma la limpieza. */
  @IsString()
  @MaxLength(200)
  confirmName: string;
}

/** Cuántos registros tiene (o tenía) el negocio de cada tipo que borra la limpieza. */
export class ClientDataCountsDto {
  reservations: number;
  /** De las anteriores, las que aún no se han jugado. */
  upcomingReservations: number;
  payments: number;
  refunds: number;
  sales: number;
  products: number;
  stockMovements: number;
  suppliers: number;
  cashSessions: number;
  coupons: number;
  couponCards: number;
  customers: number;
}

export class DeleteUsersDto {
  /** Ids de los jugadores a eliminar (hasta 100 por vez). */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  ids: string[];
}

export class DeleteUsersResultDto {
  /** Jugadores eliminados. */
  deleted: number;
  /** Ids ignorados: no existen o no son jugadores (los negocios y super admins no se borran aquí). */
  skipped: number;
}

export class AdminUserDto {
  id: string;
  displayName: string;
  email: string | null;
  phone: string | null;
  @ApiProperty({ enum: UserRole })
  role: UserRole;
  verified: boolean;
  createdAt: Date;
  /** Negocio que administra (si es ADMIN_NEGOCIO). */
  businessName: string | null;
  /** Formas de iniciar sesión: password, google, apple. */
  authProviders: string[];
  /** Cuándo se bloqueó la cuenta; null si está activa. */
  bannedAt: Date | null;
  bannedReason: string | null;
  /** Quién creó la cuenta del jugador; null en negocios, super admins o sin dato. */
  @ApiProperty({ enum: UserOrigin, nullable: true })
  origin: UserOrigin | null;
  /** Negocio que la creó (origin = BUSINESS), si aún existe. */
  createdByBusinessName: string | null;
  /** Actividad del jugador; null en negocios y super admins. */
  @ApiProperty({ type: () => PlayerActivityDto, nullable: true })
  activity: PlayerActivityDto | null;
}

export class PlayerReservationCountsDto {
  total: number;
  /** Completadas, o confirmadas cuyo turno ya terminó. */
  played: number;
  /** Confirmadas que aún no terminan. */
  upcoming: number;
  cancelled: number;
  noShow: number;
}

export class PlayerFavoriteBusinessDto {
  id: string;
  name: string;
  reservations: number;
}

export class PlayerFavoriteCourtDto {
  id: string;
  name: string;
  businessName: string;
  reservations: number;
}

export class PlayerFavoriteSportDto {
  @ApiProperty({ enum: Sport })
  sport: Sport;
  reservations: number;
}

export class PlayerActivityDto {
  reservations: PlayerReservationCountsDto;
  /** Inicio de la última reserva ya empezada y no cancelada. */
  lastReservationAt: Date | null;
  lastLoginAt: Date | null;
  /** Lo más reciente entre el último ingreso y la última reserva creada. */
  lastActivityAt: Date | null;
  /** Ventas (bebidas, snacks…) cargadas a sus reservas. */
  consumptions: { sales: number; total: number };
  /** Tarjetas de bono: en curso, ganadas sin usar y redimidas. */
  coupons: { inProgress: number; earned: number; redeemed: number };
  /** Pagos aprobados de sus reservas y consumos. */
  totalPaid: number;
  @ApiProperty({ type: PlayerFavoriteBusinessDto, nullable: true })
  favoriteBusiness: PlayerFavoriteBusinessDto | null;
  @ApiProperty({ type: PlayerFavoriteCourtDto, nullable: true })
  favoriteCourt: PlayerFavoriteCourtDto | null;
  @ApiProperty({ type: PlayerFavoriteSportDto, nullable: true })
  favoriteSport: PlayerFavoriteSportDto | null;
}

export class PlayerBusinessStatDto {
  id: string;
  name: string;
  reservations: number;
  played: number;
  paid: number;
}

export class PlayerReservationDto {
  id: string;
  start: Date;
  end: Date;
  @ApiProperty({ enum: ReservationStatus })
  status: ReservationStatus;
  @ApiProperty({ enum: ReservationSource })
  source: ReservationSource;
  businessName: string;
  courtName: string;
  @ApiProperty({ enum: Sport })
  sport: Sport;
  totalPrice: number;
  consumptionsTotal: number;
}

export class PlayerCouponDto {
  id: string;
  couponName: string;
  businessName: string;
  @ApiProperty({ enum: CouponCardStatus })
  status: CouponCardStatus;
  cycle: number;
  /** Reservas sumadas a esta tarjeta. */
  stamps: number;
  required: number;
  rewardDescription: string;
}

export class PlayerDetailDto {
  user: AdminUserDto;
  activity: PlayerActivityDto;
  /** Sedes donde ha reservado, de la más frecuente a la menos. */
  businesses: PlayerBusinessStatDto[];
  /** Sus últimas 15 reservas. */
  recentReservations: PlayerReservationDto[];
  coupons: PlayerCouponDto[];
}

export class UserPageDto {
  @ApiProperty({ type: [AdminUserDto] })
  items: AdminUserDto[];
  total: number;
  page: number;
  pageSize: number;
}

// ---------- Planes ----------

export class PlanBenefitInputDto {
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  title: string;

  @IsString()
  @MaxLength(200)
  detail: string;
}

export class CreatePlanDto {
  /** @example Pro */
  @IsString()
  @MinLength(2)
  @MaxLength(40)
  name: string;

  /** Precio mensual en COP. @example 179000 */
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  monthlyPrice: number;

  /** Canchas activas permitidas. @example 8 */
  @IsInt()
  @Min(1)
  @Max(500)
  courtLimit: number;

  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => PlanBenefitInputDto)
  benefits: PlanBenefitInputDto[];

  /**
   * Uso interno: lo marca el panel al crear un negocio nuevo con plan a
   * medida (nunca lo manda el formulario de "Nuevo plan" del catálogo).
   */
  @IsOptional()
  @IsBoolean()
  isCustom?: boolean;
}

export class AssignCustomPlanDto {
  /** Canchas contratadas a medida. @example 20 */
  @IsInt()
  @Min(1)
  @Max(500)
  courtLimit: number;

  /** Precio mensual total en COP, ya negociado. @example 350000 */
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  monthlyPrice: number;
}

export class UpdatePlanDto extends PartialType(CreatePlanDto) {
  /** Tabla completa de un plan por canchas, en COP: la posición 0 es 1 cancha. */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(MAX_PRICED_COURTS)
  @ArrayMaxSize(MAX_PRICED_COURTS)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(100_000_000, { each: true })
  courtPrices?: number[];
}

export class PlanDto extends OmitType(CreatePlanDto, [] as const) {
  id: string;
  /** El precio depende de las canchas contratadas: se edita la tabla, no el precio ni el límite. */
  pricedByCourts: boolean;
  /** Plan de un solo negocio, creado desde su ficha: no sale en el catálogo. */
  isCustom: boolean;
  /** Tabla de precios de un plan por canchas; vacía en los demás. */
  courtPrices: { courts: number; monthlyPrice: number }[];
  /** Negocios suscritos a este plan. */
  subscriptions: number;
}

export class UpdateBillingSettingsDto {
  /** Precio mensual en COP del módulo Ventas e inventario; 0 = sin precio. @example 50000 */
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  salesModulePrice: number;
}

export class BillingSettingsDto extends UpdateBillingSettingsDto {
  /** Negocios con el módulo activo. */
  salesModuleClients: number;
}

// ---------- Enums ----------

export class SystemEnumDto {
  name: string;
  description: string;
  values: string[];
}
