import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type Subscription } from '../generated/prisma/client.js';
import { SubscriptionPaymentMethod } from '../generated/prisma/enums.js';
import {
  MAX_PRICED_COURTS,
  monthlyBill,
  priceForCourts,
  salesModuleListPrice,
  subscriptionTerms,
} from '../common/plan-pricing.js';
import { isInGrace, isPlanExpired } from '../common/trial.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  breakdownOf,
  discountTotalOf,
  type BillBreakdown,
  type OneOffDiscount,
} from './billing-detail.js';
import { invoiceCode, renderInvoicePdf } from './billing-invoice.pdf.js';
import { renderBillingPdf, type BillingReport } from './billing-report.js';
import { ClientsService } from './clients.service.js';
import {
  BillingOverviewDto,
  BillingOverviewQueryDto,
  BusinessPaymentDto,
  CASH_METHODS,
  DueClientDto,
  InactiveClientDto,
  InactivityReason,
  PAYMENT_METHOD_NAMES,
  PaymentQuoteDto,
  PaymentQuoteQueryDto,
  PaymentsQueryDto,
  PaymentsReportQueryDto,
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

    const oneOff = oneOffOf(dto);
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

    const save = async () => {
      const detail = await this.currentBreakdown(businessId, months, oneOff);

      return this.prisma.subscriptionPayment.create({
        data: {
          businessId,
          amount: dto.amount,
          method: dto.method,
          account,
          reference,
          paidAt: paidAtOf(dto.paidAt, now),
          months,
          periodStart,
          periodEnd: client.nextPayment ?? periodStart,
          planName: client.plan?.name ?? before?.plan.name ?? '',
          courts: detail?.courts ?? null,
          planMonthly: detail?.planMonthly ?? 0,
          salesModuleMonthly: detail?.salesModuleMonthly ?? 0,
          discountMonthly: detail?.discountMonthly ?? 0,
          discountLabel: detail?.discountLabel ?? null,
          totalDue: detail?.totalDue ?? 0,
          note: dto.note?.trim() || null,
          createdById: actorId,
        },
        include: { business: { select: { name: true } } },
      });
    };
    // Sin pago guardado no puede quedar el plan renovado: al reintentar se sumaría dos veces.
    const payment = await save().catch(async (error: unknown) => {
      await this.restoreSubscription(businessId, before);
      throw error;
    });
    return toPaymentDto(payment);
  }

  /** Deja la suscripción como estaba antes de un pago que no se pudo guardar. */
  private async restoreSubscription(
    businessId: string,
    before: (Subscription & { plan?: unknown }) | null,
  ): Promise<void> {
    if (!before) {
      await this.prisma.subscription.delete({ where: { businessId } });
      return;
    }
    const data = { ...before };
    delete data.plan;
    await this.prisma.subscription.update({
      where: { businessId },
      data: data as Subscription,
    });
  }

  /**
   * Cuánto corresponde cobrar a un cliente por N meses: plan, canchas, módulo,
   * descuento y total. Sirve para llenar el cobro y es lo mismo que se guarda al registrarlo.
   */
  async quote(
    businessId: string,
    query: PaymentQuoteQueryDto,
  ): Promise<PaymentQuoteDto> {
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: {
        id: true,
        name: true,
        salesModuleEnabled: true,
        subscription: { include: { plan: true } },
        _count: { select: { courts: { where: { isActive: true } } } },
      },
    });
    if (!business) throw new NotFoundException('El cliente no existe');
    const oneOff = oneOffOf(query);
    const current = business.subscription;
    const paidCurrent = current && !current.trialEndsAt ? current : null;
    const base = {
      businessId: business.id,
      businessName: business.name,
      currentPlanName: paidCurrent?.plan.name ?? null,
      activeCourts: business._count.courts,
      months: query.months,
    };
    const salesPrice = await salesModuleListPrice(this.prisma);
    const currentMonthly = paidCurrent
      ? monthlyBill(
          subscriptionTerms(paidCurrent).monthlyPrice,
          business.salesModuleEnabled,
          salesPrice,
          paidCurrent,
        ).totalMonthlyPrice
      : null;

    // En prueba o sin plan hay que elegir cuál paga; mientras no, no hay nada que cobrar.
    if (!query.planId && !paidCurrent) {
      return {
        ...base,
        needsPlan: true,
        planName: null,
        courts: null,
        planMonthly: 0,
        salesModuleMonthly: 0,
        discountMonthly: 0,
        discountTotal: 0,
        discountLabel: null,
        currentMonthly,
        fixedDiscountType: null,
        fixedDiscountValue: null,
        monthlyTotal: 0,
        totalDue: 0,
      };
    }

    const plan = query.planId
      ? await this.prisma.plan.findUnique({ where: { id: query.planId } })
      : paidCurrent!.plan;
    if (!plan) throw new NotFoundException('El plan no existe');
    const samePlan = !!paidCurrent && paidCurrent.planId === plan.id;

    let courts: number | null = null;
    let planMonthly = plan.monthlyPrice;
    if (plan.pricedByCourts) {
      courts =
        query.courts ??
        (samePlan ? paidCurrent.courts : null) ??
        Math.min(Math.max(business._count.courts, 1), MAX_PRICED_COURTS);
      try {
        planMonthly = priceForCourts(plan.courtPrices, courts);
      } catch {
        throw new BadRequestException(
          `El plan ${plan.name} no tiene precio para ${courts} canchas`,
        );
      }
    }

    // Cambiar de plan borra el descuento; renovar el mismo lo mantiene.
    const breakdown = breakdownOf({
      planName: plan.name,
      courts,
      months: query.months,
      planMonthly,
      salesModuleEnabled: business.salesModuleEnabled,
      salesModulePrice: salesPrice,
      discount: samePlan ? paidCurrent : null,
      oneOff,
    });
    return {
      ...base,
      needsPlan: !paidCurrent,
      currentMonthly,
      fixedDiscountType: samePlan ? paidCurrent.discountType : null,
      fixedDiscountValue: samePlan ? paidCurrent.discountValue : null,
      ...breakdown,
    };
  }

  /** El desglose de lo que corresponde pagar según la suscripción tal como quedó. */
  private async currentBreakdown(
    businessId: string,
    months: number,
    oneOff: OneOffDiscount | null,
  ): Promise<BillBreakdown | null> {
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: {
        salesModuleEnabled: true,
        subscription: { include: { plan: true } },
      },
    });
    const subscription = business?.subscription;
    if (!business || !subscription) return null;
    return breakdownOf({
      planName: subscription.plan.name,
      courts: subscription.plan.pricedByCourts ? subscription.courts : null,
      months,
      planMonthly: subscriptionTerms(subscription).monthlyPrice,
      salesModuleEnabled: business.salesModuleEnabled,
      salesModulePrice: await salesModuleListPrice(this.prisma),
      discount: subscription,
      oneOff,
    });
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
    const where = paymentsWhere(query);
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

  /** Comprobante en PDF de un pago, para descargarlo y enviarlo al cliente. */
  async invoice(
    paymentId: string,
  ): Promise<{ filename: string; buffer: Buffer }> {
    return this.renderInvoice({ id: paymentId }, { withNote: true });
  }

  /** El comprobante para el propio negocio: solo de sus pagos y sin la nota interna. */
  async ownInvoice(
    ownerId: string,
    paymentId: string,
  ): Promise<{ filename: string; buffer: Buffer }> {
    return this.renderInvoice(
      { id: paymentId, business: { ownerId } },
      { withNote: false },
    );
  }

  /** Historial de facturación del propio negocio, del más reciente al más antiguo. */
  async ownPayments(ownerId: string): Promise<BusinessPaymentDto[]> {
    const rows = await this.prisma.subscriptionPayment.findMany({
      where: { business: { ownerId } },
      orderBy: { paidAt: 'desc' },
    });
    return rows.map((row) => ({
      id: row.id,
      number: row.number,
      paidAt: row.paidAt,
      planName: row.planName,
      courts: row.courts,
      months: row.months,
      periodStart: row.periodStart,
      periodEnd: row.periodEnd,
      discountTotal: discountTotalOf(row),
      totalDue: row.totalDue,
      amount: row.amount,
    }));
  }

  private async renderInvoice(
    where: Prisma.SubscriptionPaymentWhereInput,
    { withNote }: { withNote: boolean },
  ): Promise<{ filename: string; buffer: Buffer }> {
    const row = await this.prisma.subscriptionPayment.findFirst({
      where,
      include: {
        business: {
          select: {
            name: true,
            address: true,
            city: { select: { name: true } },
            owner: {
              select: { displayName: true, phone: true, email: true },
            },
          },
        },
      },
    });
    if (!row) throw new NotFoundException('El pago no existe');
    const { business } = row;
    const slug = business.name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    return {
      filename: `comprobante-${invoiceCode(row.number)}-${slug}.pdf`,
      buffer: await renderInvoicePdf({
        payment: { ...toPaymentDto(row), ...(!withNote && { note: null }) },
        client: {
          ownerName: business.owner.displayName,
          phone: business.owner.phone,
          email: business.owner.email,
          address: business.address,
          city: business.city?.name ?? null,
        },
      }),
    };
  }

  /** Informe de cobros en PDF con los mismos filtros de la lista (hasta 5.000 pagos). */
  async report(
    query: PaymentsReportQueryDto,
  ): Promise<{ filename: string; buffer: Buffer }> {
    const rows = await this.prisma.subscriptionPayment.findMany({
      where: paymentsWhere(query),
      orderBy: { paidAt: 'asc' },
      take: REPORT_MAX_ROWS,
      include: { business: { select: { name: true } } },
    });
    const items = rows.map(toPaymentDto);
    const byMethod = new Map<string, { count: number; amount: number }>();
    for (const p of items) {
      const key = PAYMENT_METHOD_NAMES[p.method];
      const entry = byMethod.get(key) ?? { count: 0, amount: 0 };
      entry.count += 1;
      entry.amount += p.amount;
      byMethod.set(key, entry);
    }
    const report: BillingReport = {
      from: query.from ?? null,
      to: query.to ?? null,
      filters: {
        method: query.method ? PAYMENT_METHOD_NAMES[query.method] : null,
        search: query.search?.trim() || null,
      },
      generatedAt: new Date(),
      rows: items,
      totals: {
        count: items.length,
        amount: items.reduce((sum, p) => sum + p.amount, 0),
        totalDue: items.reduce((sum, p) => sum + p.totalDue, 0),
        discount: items.reduce((sum, p) => sum + p.discountTotal, 0),
      },
      byMethod: [...byMethod]
        .map(([method, v]) => ({ method, ...v }))
        .sort((a, b) => b.amount - a.amount),
    };
    const period =
      !report.from && !report.to
        ? 'todos'
        : report.from === report.to
          ? report.from
          : `${report.from ?? 'inicio'}_${report.to ?? 'hoy'}`;
    return {
      filename: `cobros-mi-cancha-${period}.pdf`,
      buffer: await renderBillingPdf(report),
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

/** El descuento de este cobro que venga en la petición, ya validado. */
function oneOffOf(input: {
  discountType?: 'PERCENT' | 'AMOUNT';
  discountValue?: number;
  discountReason?: string;
}): OneOffDiscount | null {
  const { discountType, discountValue = 0, discountReason } = input;
  if (!discountType) return null;
  if (discountType === 'PERCENT' && discountValue > 100) {
    throw new BadRequestException('El descuento no puede pasar del 100 %');
  }
  return { discountType, discountValue, discountReason };
}

/** «2026-12-13» (sin hora) se guarda a mediodía de Colombia para que el día no se corra al mostrarlo. */
function paidAtOf(value: string | undefined, now: Date): Date {
  if (!value) return now;
  return /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? new Date(`${value}T12:00:00-05:00`)
    : new Date(value);
}

/** Máximo de pagos por informe, para no armar PDFs gigantes. */
export const REPORT_MAX_ROWS = 5000;

/** Bogotá no tiene horario de verano: siempre UTC−5. */
const dayStart = (day: string) => new Date(`${day}T00:00:00-05:00`);
const dayEnd = (day: string) => new Date(`${day}T23:59:59.999-05:00`);

/** Filtros de la lista y del informe de cobros: método, texto y días (hora de Colombia). */
function paymentsWhere(query: {
  method?: SubscriptionPaymentMethod;
  search?: string;
  from?: string;
  to?: string;
}): Prisma.SubscriptionPaymentWhereInput {
  const search = query.search?.trim();
  return {
    method: query.method,
    paidAt: {
      gte: query.from ? dayStart(query.from.slice(0, 10)) : undefined,
      lte: query.to ? dayEnd(query.to.slice(0, 10)) : undefined,
    },
    ...(search && {
      OR: [
        { business: { name: { contains: search, mode: 'insensitive' } } },
        { reference: { contains: search, mode: 'insensitive' } },
        { account: { contains: search, mode: 'insensitive' } },
      ],
    }),
  };
}

function toPaymentDto(row: PaymentRow): SubscriptionPaymentDto {
  return {
    id: row.id,
    number: row.number,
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
    courts: row.courts,
    planMonthly: row.planMonthly,
    salesModuleMonthly: row.salesModuleMonthly,
    discountMonthly: row.discountMonthly,
    discountTotal: discountTotalOf(row),
    discountLabel: row.discountLabel,
    totalDue: row.totalDue,
    note: row.note,
    createdAt: row.createdAt,
  };
}
