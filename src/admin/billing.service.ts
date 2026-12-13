import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { SubscriptionPaymentMethod } from '../generated/prisma/enums.js';
import {
  monthlyBill,
  salesModuleListPrice,
  subscriptionTerms,
} from '../common/plan-pricing.js';
import { isInGrace, isPlanExpired } from '../common/trial.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ClientsService } from './clients.service.js';
import {
  BillingOverviewDto,
  BillingOverviewQueryDto,
  CASH_METHODS,
  DueClientDto,
  InactiveClientDto,
  InactivityReason,
  PaymentsQueryDto,
  RegisterPaymentDto,
  SubscriptionPaymentDto,
  SubscriptionPaymentPageDto,
} from './dto/billing.dto.js';

const DAY_MS = 24 * 60 * 60 * 1000;

type PaymentRow = Prisma.SubscriptionPaymentGetPayload<{
  include: { business: { select: { name: true } } };
}>;

/** Cobros de las suscripciones: pagos registrados, próximos a cobrar y negocios sin actividad. */
@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clients: ClientsService,
  ) {}

  /**
   * Registra un pago y renueva el plan por los meses pagados (con las reglas de
   * renovación de siempre: desde el vencimiento si sigue vigente, desde hoy si venció).
   */
  async registerPayment(
    businessId: string,
    dto: RegisterPaymentDto,
    actorId: string,
  ): Promise<SubscriptionPaymentDto> {
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: {
        id: true,
        name: true,
        subscription: { include: { plan: true } },
      },
    });
    if (!business) throw new NotFoundException('El cliente no existe');

    const isCash = CASH_METHODS.includes(dto.method);
    const account = dto.account?.trim() || null;
    const reference = dto.reference?.trim() || null;
    if (!isCash && (!account || !reference)) {
      throw new ConflictException(
        'Indica la cuenta que recibió el pago y la referencia del comprobante',
      );
    }
    if (reference) {
      const repeated = await this.prisma.subscriptionPayment.findFirst({
        where: {
          method: dto.method,
          reference: { equals: reference, mode: 'insensitive' },
        },
        select: { business: { select: { name: true } }, paidAt: true },
      });
      if (repeated) {
        throw new ConflictException(
          `Esa referencia ya está registrada en un pago de ${repeated.business.name}`,
        );
      }
    }

    const months = dto.months ?? 1;
    const now = new Date();
    const before = business.subscription;
    const renewing =
      !!before &&
      !before.trialEndsAt &&
      (!dto.planId || dto.planId === before.planId);
    const periodStart =
      renewing && before.nextPayment > now ? before.nextPayment : now;

    // Renueva (o asigna) el plan; si falla, no se registra el pago.
    const client = await this.clients.updateSubscription(businessId, {
      planId: dto.planId,
      courts: dto.courts,
      months,
    });

    const payment = await this.prisma.subscriptionPayment.create({
      data: {
        businessId,
        amount: dto.amount,
        method: dto.method,
        account,
        reference,
        paidAt: dto.paidAt ? new Date(dto.paidAt) : now,
        months,
        periodStart,
        periodEnd: client.nextPayment ?? periodStart,
        planName: client.plan?.name ?? before?.plan.name ?? '',
        note: dto.note?.trim() || null,
        createdById: actorId,
      },
      include: { business: { select: { name: true } } },
    });
    return toPaymentDto(payment);
  }

  async clientPayments(businessId: string): Promise<SubscriptionPaymentDto[]> {
    const exists = await this.prisma.business.count({
      where: { id: businessId },
    });
    if (!exists) throw new NotFoundException('El cliente no existe');
    const rows = await this.prisma.subscriptionPayment.findMany({
      where: { businessId },
      orderBy: { paidAt: 'desc' },
      include: { business: { select: { name: true } } },
    });
    return rows.map(toPaymentDto);
  }

  async payments(query: PaymentsQueryDto): Promise<SubscriptionPaymentPageDto> {
    const search = query.search?.trim();
    const where: Prisma.SubscriptionPaymentWhereInput = {
      method: query.method,
      paidAt: {
        gte: query.from ? new Date(query.from) : undefined,
        lt: query.to
          ? new Date(new Date(query.to).getTime() + DAY_MS)
          : undefined,
      },
      ...(search && {
        OR: [
          { business: { name: { contains: search, mode: 'insensitive' } } },
          { reference: { contains: search, mode: 'insensitive' } },
          { account: { contains: search, mode: 'insensitive' } },
        ],
      }),
    };
    const [rows, total, sum] = await Promise.all([
      this.prisma.subscriptionPayment.findMany({
        where,
        orderBy: { paidAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: { business: { select: { name: true } } },
      }),
      this.prisma.subscriptionPayment.count({ where }),
      this.prisma.subscriptionPayment.aggregate({
        where,
        _sum: { amount: true },
      }),
    ]);
    return {
      items: rows.map(toPaymentDto),
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalAmount: sum._sum.amount ?? 0,
    };
  }

  /** Próximos a cobrar y negocios sin actividad, para actuar antes de que cancelen. */
  async overview(query: BillingOverviewQueryDto): Promise<BillingOverviewDto> {
    const now = new Date();
    const horizon = new Date(now.getTime() + query.dueDays * DAY_MS);
    const monthStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 5),
    );

    const [subscriptions, salesPrice, collected] = await Promise.all([
      this.prisma.subscription.findMany({
        where: { isActive: true },
        include: {
          plan: true,
          business: {
            select: {
              id: true,
              name: true,
              createdAt: true,
              salesModuleEnabled: true,
              owner: {
                select: { displayName: true, phone: true, lastLoginAt: true },
              },
              _count: { select: { courts: { where: { isActive: true } } } },
            },
          },
        },
      }),
      salesModuleListPrice(this.prisma),
      this.prisma.subscriptionPayment.aggregate({
        where: { paidAt: { gte: monthStart } },
        _sum: { amount: true },
      }),
    ]);

    const ids = subscriptions.map((s) => s.businessId);
    const [reservations, sales, payments] = await Promise.all([
      this.prisma.reservation.groupBy({
        by: ['businessId'],
        where: { businessId: { in: ids } },
        _max: { createdAt: true },
      }),
      this.prisma.sale.groupBy({
        by: ['businessId'],
        where: { businessId: { in: ids } },
        _max: { createdAt: true },
      }),
      this.prisma.subscriptionPayment.groupBy({
        by: ['businessId'],
        where: { businessId: { in: ids } },
        _max: { paidAt: true },
      }),
    ]);
    const lastReservation = new Map(
      reservations.map((r) => [r.businessId, r._max.createdAt]),
    );
    const lastSale = new Map(
      sales.map((r) => [r.businessId, r._max.createdAt]),
    );
    const lastPayment = new Map(
      payments.map((r) => [r.businessId, r._max.paidAt]),
    );

    const upcoming: DueClientDto[] = [];
    const inactive: InactiveClientDto[] = [];

    for (const s of subscriptions) {
      const { business: b } = s;
      const isTrial = s.trialEndsAt !== null;
      const dueDate = isTrial ? s.trialEndsAt! : s.nextPayment;
      const terms = subscriptionTerms(s);
      const monthlyTotal = monthlyBill(
        terms.monthlyPrice,
        b.salesModuleEnabled,
        salesPrice,
        s,
      ).totalMonthlyPrice;

      if (dueDate <= horizon) {
        const state = isTrial
          ? dueDate <= now
            ? 'TRIAL_EXPIRED'
            : 'TRIAL_ENDING'
          : isPlanExpired(s, now)
            ? 'EXPIRED'
            : isInGrace(s, now)
              ? 'GRACE'
              : 'DUE_SOON';
        upcoming.push({
          businessId: b.id,
          businessName: b.name,
          ownerName: b.owner.displayName,
          phone: b.owner.phone,
          planName: s.plan.name,
          monthlyTotal,
          dueDate,
          daysLeft: Math.ceil((dueDate.getTime() - now.getTime()) / DAY_MS),
          state,
          lastPaymentAt: lastPayment.get(b.id) ?? null,
        });
      }

      const reservationAt = lastReservation.get(b.id) ?? null;
      const saleAt = lastSale.get(b.id) ?? null;
      const loginAt = b.owner.lastLoginAt;
      const last = [reservationAt, saleAt, loginAt]
        .filter((d): d is Date => d !== null)
        .reduce<Date>((a, d) => (d > a ? d : a), b.createdAt);
      const daysInactive = Math.floor(
        (now.getTime() - last.getTime()) / DAY_MS,
      );
      const reasons: InactivityReason[] = [];
      if (daysInactive >= query.inactiveDays) reasons.push('NO_ACTIVITY');
      if (b._count.courts === 0) reasons.push('NO_COURTS');
      if (reasons.length > 0) {
        inactive.push({
          businessId: b.id,
          businessName: b.name,
          ownerName: b.owner.displayName,
          phone: b.owner.phone,
          planName: s.plan.name,
          nextPayment: dueDate,
          isTrial,
          activeCourts: b._count.courts,
          lastReservationAt: reservationAt,
          lastSaleAt: saleAt,
          lastLoginAt: loginAt,
          daysInactive,
          reasons,
        });
      }
    }

    upcoming.sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime());
    inactive.sort((a, b) => b.daysInactive - a.daysInactive);

    const count = (state: DueClientDto['state']) =>
      upcoming.filter((u) => u.state === state).length;
    return {
      summary: {
        dueSoon: count('DUE_SOON'),
        inGrace: count('GRACE'),
        expired: count('EXPIRED') + count('TRIAL_EXPIRED'),
        trialEnding: count('TRIAL_ENDING'),
        inactive: inactive.length,
        collectedThisMonth: collected._sum.amount ?? 0,
        expectedDue: upcoming
          .filter(
            (u) => u.state !== 'TRIAL_ENDING' && u.state !== 'TRIAL_EXPIRED',
          )
          .reduce((sum, u) => sum + u.monthlyTotal, 0),
      },
      upcoming,
      inactive,
    };
  }
}

function toPaymentDto(row: PaymentRow): SubscriptionPaymentDto {
  return {
    id: row.id,
    businessId: row.businessId,
    businessName: row.business.name,
    amount: row.amount,
    method: row.method as SubscriptionPaymentMethod,
    account: row.account,
    reference: row.reference,
    paidAt: row.paidAt,
    months: row.months,
    periodStart: row.periodStart,
    periodEnd: row.periodEnd,
    planName: row.planName,
    note: row.note,
    createdAt: row.createdAt,
  };
}
