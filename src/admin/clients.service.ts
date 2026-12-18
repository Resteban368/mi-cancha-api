import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import bcrypt from 'bcryptjs';
import { Page, pageArgs, PageQueryDto } from '../common/dto/page.dto.js';
import { publicApiUrl } from '../common/public-url.js';
import {
  planPeriodOf,
  TRIAL_DAYS,
  TRIAL_PLAN_NAME,
  trialStatusOf,
} from '../common/trial.js';
import type { Prisma } from '../generated/prisma/client.js';
import {
  PaymentStatus,
  ReservationStatus,
  UserRole,
} from '../generated/prisma/enums.js';
import {
  citySelect,
  requireCity,
  toCityRef,
} from '../catalogs/dto/location.dto.js';
import { toBookingLink } from '../businesses/booking-link.js';
import {
  profileImagesSelect,
  toBusinessPhotos,
} from '../businesses/business-photos.js';
import { REQUIRED_PHOTOS } from '../courts/courts.service.js';
import {
  MAX_PRICED_COURTS,
  monthlyBill,
  salesModuleListPrice,
  subscriptionTerms,
} from '../common/plan-pricing.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { FileStorage } from '../storage/file-storage.js';
import {
  AssignCustomPlanDto,
  ClientDataCountsDto,
  ClientDetailDto,
  ClientDto,
  CreateClientDto,
  UpdateClientDto,
  UpdateClientOwnerDto,
  UpdateModulesDto,
  UpdateSubscriptionDto,
} from './dto/admin.dto.js';

const BCRYPT_ROUNDS = 12;
const RECENT_ITEMS = 10;

const planSelect = {
  id: true,
  name: true,
  monthlyPrice: true,
  courtLimit: true,
  pricedByCourts: true,
  courtPrices: true,
  isCustom: true,
} satisfies Prisma.PlanSelect;

const clientInclude = {
  city: citySelect,
  owner: { select: { id: true, displayName: true, email: true, phone: true } },
  subscription: {
    include: { plan: { select: planSelect } },
  },
  _count: { select: { courts: { where: { isActive: true } } } },
} satisfies Prisma.BusinessInclude;

type ClientRecord = Prisma.BusinessGetPayload<{
  include: typeof clientInclude;
}>;

const detailInclude = {
  city: citySelect,
  owner: {
    select: {
      id: true,
      displayName: true,
      email: true,
      phone: true,
      verified: true,
      createdAt: true,
    },
  },
  amenities: {
    select: { code: true, name: true },
    orderBy: { sortOrder: 'asc' },
  },
  profileImages: profileImagesSelect,
  subscription: {
    include: {
      plan: { select: planSelect },
    },
  },
  courts: {
    select: {
      id: true,
      name: true,
      sport: true,
      isCovered: true,
      currency: true,
      basePricePerHour: true,
      isActive: true,
      photos: { select: { slot: true } },
    },
    orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
  },
} satisfies Prisma.BusinessInclude;

@Injectable()
export class ClientsService {
  private readonly publicApiUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
    private readonly storage: FileStorage,
  ) {
    this.publicApiUrl = publicApiUrl(config);
  }

  private readonly logger = new Logger(ClientsService.name);

  async findAll(query: PageQueryDto): Promise<Page<ClientDto>> {
    const search = query.search?.trim();
    const where: Prisma.BusinessWhereInput = search
      ? {
          OR: [
            { name: { contains: search, mode: 'insensitive' } },
            { neighborhood: { contains: search, mode: 'insensitive' } },
            {
              owner: { displayName: { contains: search, mode: 'insensitive' } },
            },
            { owner: { email: { contains: search, mode: 'insensitive' } } },
            { owner: { phone: { contains: search } } },
          ],
        }
      : {};

    const [items, total] = await Promise.all([
      this.prisma.business.findMany({
        where,
        include: clientInclude,
        orderBy: { createdAt: 'desc' },
        ...pageArgs(query),
      }),
      this.prisma.business.count({ where }),
    ]);
    const salesPrice = await salesModuleListPrice(this.prisma);
    return {
      items: items.map((item) => toClientDto(item, salesPrice)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Ficha completa del cliente: negocio, responsable, plan, canchas y actividad. */
  async findOne(
    businessId: string,
    now = new Date(),
  ): Promise<ClientDetailDto> {
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      include: detailInclude,
    });
    if (!business) throw new NotFoundException('El cliente no existe');

    const last30Days = addDays(now, -30);
    const [
      reservationsTotal,
      reservationsLast30Days,
      upcomingReservations,
      approvedRevenue,
      pendingPayments,
      reservations,
      payments,
    ] = await Promise.all([
      this.prisma.reservation.count({ where: { businessId } }),
      this.prisma.reservation.count({
        where: { businessId, start: { gte: last30Days, lt: now } },
      }),
      this.prisma.reservation.count({
        where: {
          businessId,
          status: ReservationStatus.CONFIRMED,
          start: { gte: now },
        },
      }),
      this.prisma.payment.aggregate({
        where: {
          businessId,
          status: PaymentStatus.APPROVED,
          receivedAt: { gte: last30Days },
        },
        _sum: { amount: true },
      }),
      this.prisma.payment.count({
        where: { businessId, status: PaymentStatus.PENDING },
      }),
      this.prisma.reservation.findMany({
        where: { businessId },
        orderBy: { start: 'desc' },
        take: RECENT_ITEMS,
        include: { court: { select: { name: true, currency: true } } },
      }),
      this.prisma.payment.findMany({
        where: { businessId },
        orderBy: { receivedAt: 'desc' },
        take: RECENT_ITEMS,
        include: { method: { select: { name: true } } },
      }),
    ]);

    const { owner, subscription } = business;
    const salesPrice = await salesModuleListPrice(this.prisma);
    const photos = toBusinessPhotos(this.publicApiUrl, business.profileImages);
    return {
      id: business.id,
      name: business.name,
      address: business.address,
      neighborhood: business.neighborhood,
      description: business.description,
      imageUrl: photos[0]?.url ?? null,
      photos,
      city: toCityRef(business.city),
      bookingLink: toBookingLink(this.publicApiUrl, {
        slug: business.slug,
        onlineBookingEnabled: business.onlineBookingEnabled,
        subscription: business.subscription,
        courts: business.courts.filter((c) => c.isActive),
      }),
      latitude: business.latitude,
      longitude: business.longitude,
      modules: {
        sales: {
          enabled: business.salesModuleEnabled,
          enabledAt: business.salesModuleEnabledAt,
          monthlyPrice: salesPrice,
        },
      },
      amenities: business.amenities,
      createdAt: business.createdAt,
      updatedAt: business.updatedAt,
      owner: {
        id: owner.id,
        fullName: owner.displayName,
        email: owner.email,
        phone: owner.phone,
        verified: owner.verified,
        createdAt: owner.createdAt,
      },
      subscription: subscription && {
        plan: contractedPlan(subscription),
        ...monthlyBill(
          subscriptionTerms(subscription).monthlyPrice,
          business.salesModuleEnabled,
          salesPrice,
          subscription,
        ),
        discountType: subscription.discountType,
        discountValue: subscription.discountValue,
        discountReason: subscription.discountReason,
        since: subscription.since,
        nextPayment: subscription.nextPayment,
        months: subscription.months,
        ...planPeriodOf(subscription),
        isActive: subscription.isActive,
        autoBilling: subscription.autoBilling,
        ...trialStatusOf(subscription),
      },
      courts: business.courts.map(({ photos, basePricePerHour, ...court }) => {
        const slots = new Set(photos.map((p) => p.slot));
        return {
          ...court,
          basePricePerHour: Number(basePricePerHour),
          isComplete: REQUIRED_PHOTOS.every((s) => slots.has(s)),
        };
      }),
      stats: {
        reservationsTotal,
        reservationsLast30Days,
        upcomingReservations,
        approvedRevenueLast30Days: Number(approvedRevenue._sum.amount ?? 0),
        pendingPayments,
      },
      recentReservations: reservations.map((r) => ({
        id: r.id,
        start: r.start,
        end: r.end,
        courtName: r.court.name,
        customerName: r.customerName,
        totalPrice: Number(r.totalPrice),
        currency: r.court.currency,
        status: r.status,
        source: r.source,
        cancellationReason: r.cancellationReason,
      })),
      recentPayments: payments.map((p) => ({
        id: p.id,
        receivedAt: p.receivedAt,
        customerName: p.customerName,
        amount: Number(p.amount),
        method: p.method.name,
        concept: p.concept,
        status: p.status,
      })),
    };
  }

  /** Lanza 404 si el cliente (negocio) no existe. */
  async requireClient(businessId: string): Promise<void> {
    const count = await this.prisma.business.count({
      where: { id: businessId },
    });
    if (!count) throw new NotFoundException('El cliente no existe');
  }

  /** Crea el usuario de negocio, su negocio y la suscripción al plan elegido. */
  async create(dto: CreateClientDto): Promise<ClientDto> {
    const email = dto.email.toLowerCase();
    const [existing, plan] = await Promise.all([
      this.prisma.user.findUnique({ where: { email } }),
      this.prisma.plan.findUnique({ where: { id: dto.planId } }),
    ]);
    if (existing) throw new ConflictException('El email ya está registrado');
    if (!plan) throw new NotFoundException('El plan no existe');
    assertCourtsAllowed(plan, dto.courts);
    await requireCity(this.prisma, dto.cityId);

    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);
    const business = await this.prisma.business.create({
      data: {
        name: dto.businessName,
        address: dto.address,
        neighborhood: dto.neighborhood,
        city: { connect: { id: dto.cityId } },
        owner: {
          create: {
            email,
            passwordHash,
            displayName: dto.fullName,
            phone: dto.phone,
            role: UserRole.ADMIN_NEGOCIO,
            verified: true,
          },
        },
        subscription: {
          create: {
            planId: plan.id,
            courts: plan.pricedByCourts ? (dto.courts ?? 1) : null,
            ...periodFor(plan.name, dto.months),
            autoBilling: plan.monthlyPrice > 0,
          },
        },
      },
      include: clientInclude,
    });
    return toClientDto(business, await salesModuleListPrice(this.prisma));
  }

  /** Activa o desactiva módulos del negocio y devuelve la ficha. */
  async updateModules(
    businessId: string,
    dto: UpdateModulesDto,
  ): Promise<ClientDetailDto> {
    await this.requireClient(businessId);
    const current = await this.prisma.business.findUniqueOrThrow({
      where: { id: businessId },
      select: { salesModuleEnabled: true },
    });
    // La fecha de activación solo cambia si el estado cambia.
    if (dto.sales !== current.salesModuleEnabled) {
      await this.prisma.business.update({
        where: { id: businessId },
        data: {
          salesModuleEnabled: dto.sales,
          salesModuleEnabledAt: dto.sales ? new Date() : null,
        },
      });
    }
    return this.findOne(businessId);
  }

  /** Cambia el plan o activa/suspende la suscripción del cliente. */

  async updateSubscription(
    businessId: string,
    dto: UpdateSubscriptionDto,
  ): Promise<ClientDto> {
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      include: {
        subscription: { include: { plan: true } },
        _count: { select: { courts: { where: { isActive: true } } } },
      },
    });
    if (!business) throw new NotFoundException('El cliente no existe');

    let planPeriod: { nextPayment: Date; trialEndsAt: Date | null } | undefined;
    // Cambiar de plan borra el descuento; uno indicado en la misma petición manda.
    const changingPlan =
      !!dto.planId &&
      !!business.subscription &&
      business.subscription.planId !== dto.planId;
    const discountData = discountDataOf(dto, changingPlan);
    let courts: number | null | undefined = dto.courts;
    if (dto.planId) {
      const plan = await this.prisma.plan.findUnique({
        where: { id: dto.planId },
      });
      if (!plan) throw new NotFoundException('El plan no existe');
      // Cambiar de plan reinicia el periodo: un plan de pago quita la prueba y «Prueba» la reinicia.
      // Volver a asignar el mismo plan de pago es una renovación: suma desde el vencimiento.
      const current = business.subscription;
      const renewing =
        !!current && current.planId === plan.id && !current.trialEndsAt;
      planPeriod = periodFor(
        plan.name,
        dto.months,
        renewing ? current.nextPayment : undefined,
      );
      assertCourtsAllowed(plan, dto.courts);
      courts = plan.pricedByCourts
        ? (dto.courts ??
          business.subscription?.courts ??
          courtsForActive(business._count.courts))
        : null;
    } else if (dto.months !== undefined) {
      // Renovar el plan actual: suma los meses a su vencimiento (o desde hoy si ya venció).
      const current = business.subscription;
      if (!current) {
        throw new ConflictException(
          'El cliente no tiene plan: indica planId para asignarle uno',
        );
      }
      if (current.trialEndsAt) {
        throw new ConflictException(
          'El cliente está en prueba gratuita: asígnale un plan de pago para contratar meses',
        );
      }
      planPeriod = periodFor(
        current.plan.name,
        dto.months,
        current.nextPayment,
      );
      if (dto.courts !== undefined) {
        assertCourtsAllowed(current.plan, dto.courts);
      }
    } else if (dto.courts !== undefined) {
      if (!business.subscription) {
        throw new ConflictException(
          'El cliente no tiene plan: indica planId para asignarle uno',
        );
      }
      assertCourtsAllowed(business.subscription.plan, dto.courts);
    }

    if (business.subscription) {
      await this.prisma.subscription.update({
        where: { businessId },
        data: {
          planId: dto.planId,
          courts,
          isActive: dto.isActive,
          ...discountData,
          ...planPeriod,
        },
      });
    } else {
      if (!dto.planId) {
        throw new ConflictException(
          'El cliente no tiene plan: indica planId para asignarle uno',
        );
      }
      await this.prisma.subscription.create({
        data: {
          businessId,
          planId: dto.planId,
          courts,
          isActive: dto.isActive ?? true,
          ...discountData,
          ...(planPeriod ?? periodFor(undefined)),
        },
      });
    }

    const updated = await this.prisma.business.findUniqueOrThrow({
      where: { id: businessId },
      include: clientInclude,
    });
    return toClientDto(updated, await salesModuleListPrice(this.prisma));
  }

  /**
   * Plan a medida para un negocio puntual (canchas y precio elegidos a mano,
   * fuera del catálogo). Si ya tenía uno personalizado, lo actualiza en vez
   * de crear otro — así no quedan planes de un solo uso huérfanos.
   */
  async assignCustomPlan(
    businessId: string,
    dto: AssignCustomPlanDto,
  ): Promise<ClientDto> {
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: {
        name: true,
        subscription: {
          select: { plan: { select: { id: true, isCustom: true } } },
        },
      },
    });
    if (!business) throw new NotFoundException('El cliente no existe');

    let planId: string;
    if (business.subscription?.plan.isCustom) {
      const plan = await this.prisma.plan.update({
        where: { id: business.subscription.plan.id },
        data: { monthlyPrice: dto.monthlyPrice, courtLimit: dto.courtLimit },
      });
      planId = plan.id;
    } else {
      const plan = await this.prisma.plan.create({
        data: {
          name: `Personalizado: ${business.name} #${businessId.slice(0, 8)}`,
          monthlyPrice: dto.monthlyPrice,
          courtLimit: dto.courtLimit,
          isCustom: true,
          pricedByCourts: false,
          benefits: [],
        },
      });
      planId = plan.id;
    }

    return this.updateSubscription(businessId, { planId });
  }

  /** Actualiza datos del negocio, dirección y georreferenciación (lat/lng). */
  async update(
    businessId: string,
    dto: UpdateClientDto,
  ): Promise<ClientDetailDto> {
    await this.requireClient(businessId);
    if (dto.cityId) await requireCity(this.prisma, dto.cityId);
    if (dto.latitude !== undefined || dto.longitude !== undefined) {
      if ((dto.latitude === null) !== (dto.longitude === null)) {
        throw new ConflictException(
          'Debes enviar latitud y longitud juntos, o ambos en null',
        );
      }
    }

    await this.prisma.business.update({
      where: { id: businessId },
      data: {
        ...(dto.name !== undefined && { name: dto.name }),
        ...(dto.address !== undefined && { address: dto.address }),
        ...(dto.neighborhood !== undefined && {
          neighborhood: dto.neighborhood,
        }),
        ...(dto.cityId !== undefined && { cityId: dto.cityId }),
        ...(dto.description !== undefined && { description: dto.description }),
        ...(dto.latitude !== undefined && { latitude: dto.latitude }),
        ...(dto.longitude !== undefined && { longitude: dto.longitude }),
      },
    });

    return this.findOne(businessId);
  }

  /** Edita los datos del responsable (nombre, correo, celular); el correo y el celular no se repiten. */
  async updateOwner(
    businessId: string,
    dto: UpdateClientOwnerDto,
  ): Promise<ClientDetailDto> {
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: { ownerId: true },
    });
    if (!business) throw new NotFoundException('El cliente no existe');

    const email = dto.email?.toLowerCase();
    const phone =
      dto.phone === undefined ? undefined : dto.phone.trim() || null;
    if (email) {
      const taken = await this.prisma.user.findUnique({ where: { email } });
      if (taken && taken.id !== business.ownerId) {
        throw new ConflictException('El email ya está registrado');
      }
    }
    if (phone) {
      const taken = await this.prisma.user.findFirst({
        where: {
          phone,
          role: UserRole.ADMIN_NEGOCIO,
          id: { not: business.ownerId },
        },
        select: { id: true },
      });
      if (taken) {
        throw new ConflictException('Ese celular ya lo usa otro responsable');
      }
    }

    await this.prisma.user.update({
      where: { id: business.ownerId },
      data: {
        ...(dto.fullName !== undefined && { displayName: dto.fullName }),
        ...(email !== undefined && { email }),
        ...(phone !== undefined && { phone }),
      },
    });
    return this.findOne(businessId);
  }

  /**
   * Elimina el cliente de forma definitiva: negocio, canchas, reservas, clientes, pagos y la cuenta
   * del responsable. Las fotos se borran del almacenamiento después (si falla, solo se avisa en el log).
   */
  /** Lo que borraría la limpieza del negocio, para mostrarlo antes de confirmar. */
  async dataCounts(
    businessId: string,
    now = new Date(),
  ): Promise<ClientDataCountsDto> {
    await this.requireClient(businessId);
    const where = { businessId };
    const [
      reservations,
      upcomingReservations,
      payments,
      refunds,
      sales,
      products,
      stockMovements,
      suppliers,
      cashSessions,
      coupons,
      couponCards,
      customers,
    ] = await Promise.all([
      this.prisma.reservation.count({ where }),
      this.prisma.reservation.count({
        where: {
          businessId,
          start: { gte: now },
          status: { not: ReservationStatus.CANCELLED },
        },
      }),
      this.prisma.payment.count({ where }),
      this.prisma.refund.count({ where }),
      this.prisma.sale.count({ where }),
      this.prisma.product.count({ where }),
      this.prisma.stockMovement.count({ where }),
      this.prisma.supplier.count({ where }),
      this.prisma.cashSession.count({ where }),
      this.prisma.coupon.count({ where }),
      this.prisma.couponCard.count({ where: { coupon: { businessId } } }),
      this.prisma.customer.count({ where }),
    ]);
    return {
      reservations,
      upcomingReservations,
      payments,
      refunds,
      sales,
      products,
      stockMovements,
      suppliers,
      cashSessions,
      coupons,
      couponCards,
      customers,
    };
  }

  /**
   * Deja el negocio como recién creado: borra su operación (reservas, pagos, ventas, caja,
   * inventario, cupones y clientes). Conserva el negocio, sus canchas y fotos, la cuenta del
   * responsable, el plan y las cuentas de los jugadores. Es todo o nada.
   */
  async wipeData(
    businessId: string,
    confirmName: string,
  ): Promise<ClientDataCountsDto> {
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: {
        name: true,
        coupons: { select: { imagePath: true } },
      },
    });
    if (!business) throw new NotFoundException('El cliente no existe');
    if (!sameName(confirmName, business.name)) {
      throw new BadRequestException(
        'El nombre escrito no coincide con el del negocio',
      );
    }

    const counts = await this.dataCounts(businessId);
    const where = { businessId };
    // El resto cae en cascada: tarjetas y sellos con el cupón, ítems con la venta,
    // gastos y movimientos con el turno de caja.
    await this.prisma.$transaction([
      this.prisma.slotHold.deleteMany({ where }),
      this.prisma.couponPayment.deleteMany({ where }),
      this.prisma.coupon.deleteMany({ where }),
      this.prisma.refund.deleteMany({ where }),
      this.prisma.payment.deleteMany({ where }),
      this.prisma.sale.deleteMany({ where }),
      this.prisma.stockMovement.deleteMany({ where }),
      this.prisma.product.deleteMany({ where }),
      this.prisma.cashExpense.deleteMany({ where }),
      this.prisma.cashMovement.deleteMany({ where }),
      this.prisma.cashSession.deleteMany({ where }),
      this.prisma.supplier.deleteMany({ where }),
      this.prisma.reservation.deleteMany({ where }),
      this.prisma.reservationGroup.deleteMany({ where }),
      this.prisma.customer.deleteMany({ where }),
    ]);

    await Promise.all(
      business.coupons.flatMap(({ imagePath }) =>
        imagePath
          ? [
              this.storage
                .delete(imagePath)
                .catch((error: unknown) =>
                  this.logger.warn(
                    `No se pudo borrar ${imagePath}: ${String(error)}`,
                  ),
                ),
            ]
          : [],
      ),
    );
    return counts;
  }

  async remove(businessId: string): Promise<void> {
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: {
        ownerId: true,
        owner: { select: { role: true } },
        profileImages: { select: { storagePath: true } },
        courts: { select: { photos: { select: { storagePath: true } } } },
      },
    });
    if (!business) throw new NotFoundException('El cliente no existe');
    if (business.owner.role !== UserRole.ADMIN_NEGOCIO) {
      throw new ConflictException('Solo se pueden eliminar cuentas de negocio');
    }

    // Las reservas se borran antes que las canchas (la relación con la cancha es RESTRICT);
    // el resto cae en cascada al borrar la cuenta del responsable.
    await this.prisma.$transaction([
      this.prisma.reservation.deleteMany({ where: { businessId } }),
      this.prisma.user.delete({ where: { id: business.ownerId } }),
    ]);

    const paths = [
      ...business.profileImages.map((i) => i.storagePath),
      ...business.courts.flatMap((c) => c.photos.map((p) => p.storagePath)),
    ];
    await Promise.all(
      paths.map((path) =>
        this.storage
          .delete(path)
          .catch((error: unknown) =>
            this.logger.warn(`No se pudo borrar ${path}: ${String(error)}`),
          ),
      ),
    );
  }
}

/** Compara nombres como lo hace el diálogo de confirmación. */
function sameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** Solo un plan por canchas admite indicar cuántas se contratan. */
function assertCourtsAllowed(
  plan: { name: string; pricedByCourts: boolean },
  courts: number | undefined,
): void {
  if (courts !== undefined && !plan.pricedByCourts) {
    throw new ConflictException(
      `El plan ${plan.name} no se contrata por cantidad de canchas`,
    );
  }
}

/** El plan como lo ve el cliente: con su precio y límite, sin la tabla completa. */
function contractedPlan(
  subscription: NonNullable<ClientRecord['subscription']>,
) {
  const { courtPrices: _table, ...plan } = subscription.plan;
  return { ...plan, ...subscriptionTerms(subscription) };
}

/** Canchas a contratar por defecto: las que el negocio ya tiene activas, dentro de la tabla. */
function courtsForActive(activeCourts: number): number {
  return Math.min(Math.max(activeCourts, 1), MAX_PRICED_COURTS);
}

/**
 * Campos de descuento a guardar según la petición: nada si no la menciona, todo
 * en null al quitarlo (o al cambiar de plan) y tipo + valor + motivo al fijarlo.
 */
export function discountDataOf(
  dto: Pick<
    UpdateSubscriptionDto,
    'discountType' | 'discountValue' | 'discountReason'
  >,
  changingPlan: boolean,
):
  | {
      discountType: 'PERCENT' | 'AMOUNT' | null;
      discountValue: number | null;
      discountReason: string | null;
    }
  | undefined {
  const cleared = {
    discountType: null,
    discountValue: null,
    discountReason: null,
  };
  if (dto.discountType === undefined && dto.discountValue === undefined) {
    return changingPlan ? cleared : undefined;
  }
  if (dto.discountType === null) return cleared;
  if (!dto.discountType || dto.discountValue === undefined) {
    throw new BadRequestException(
      'Indica el tipo y el valor del descuento (o discountType null para quitarlo)',
    );
  }
  if (dto.discountType === 'PERCENT' && dto.discountValue > 100) {
    throw new BadRequestException('El porcentaje no puede pasar de 100');
  }
  return {
    discountType: dto.discountType,
    discountValue: dto.discountValue,
    discountReason: dto.discountReason?.trim() || null,
  };
}

/**
 * Vencimiento, fin de prueba y meses de un plan recién asignado o renovado.
 * En un plan de pago el periodo son [months] meses (1 por defecto) contados
 * desde hoy, o desde [extendFrom] si esa fecha aún no llega (renovación
 * anticipada: no se pierden los días que sobraban). Limpia el aviso de
 * vencimiento para que se avise de nuevo en el siguiente periodo.
 */
export function periodFor(
  planName: string | undefined,
  months = 1,
  extendFrom?: Date,
  now = new Date(),
): {
  nextPayment: Date;
  trialEndsAt: Date | null;
  months: number | null;
  expiryNoticeAt: null;
} {
  if (planName === TRIAL_PLAN_NAME) {
    const trialEndsAt = addDays(now, TRIAL_DAYS);
    return {
      nextPayment: trialEndsAt,
      trialEndsAt,
      months: null,
      expiryNoticeAt: null,
    };
  }
  const base = extendFrom && extendFrom > now ? extendFrom : now;
  return {
    nextPayment: addMonths(base, months),
    trialEndsAt: null,
    months,
    expiryNoticeAt: null,
  };
}

/** Suma meses de calendario; si el día no existe (31 + 1 mes) cae al último del mes. */
export function addMonths(date: Date, months: number): Date {
  const result = new Date(date.getTime());
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDay = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0),
  ).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

function toClientDto(b: ClientRecord, salesPrice: number): ClientDto {
  const plan = b.subscription ? contractedPlan(b.subscription) : null;
  return {
    id: b.id,
    name: b.name,
    address: b.address,
    neighborhood: b.neighborhood,
    city: toCityRef(b.city),
    createdAt: b.createdAt,
    owner: {
      id: b.owner.id,
      fullName: b.owner.displayName,
      email: b.owner.email,
      phone: b.owner.phone,
    },
    plan,
    ...monthlyBill(
      plan?.monthlyPrice ?? 0,
      b.salesModuleEnabled,
      salesPrice,
      b.subscription,
    ),
    subscriptionActive: b.subscription?.isActive ?? false,
    nextPayment: b.subscription?.nextPayment ?? null,
    ...planPeriodOf(b.subscription),
    ...trialStatusOf(b.subscription),
    activeCourts: b._count.courts,
  };
}
