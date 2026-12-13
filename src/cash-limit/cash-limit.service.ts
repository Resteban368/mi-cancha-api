import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { BusinessesService } from '../businesses/businesses.service.js';
import { CASH_METHOD } from '../cash/cash.service.js';
import { CashMovementType, PaymentStatus } from '../generated/prisma/enums.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  CashLimitDto,
  CashLimitLevel,
  CashLimitStatusDto,
  DEFAULT_WARN_PERCENT,
  UpdateCashLimitDto,
} from './dto/cash-limit.dto.js';

const RANK: Record<CashLimitLevel, number> = {
  [CashLimitLevel.OK]: 0,
  [CashLimitLevel.WARNING]: 1,
  [CashLimitLevel.REACHED]: 2,
};

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Nivel y porcentaje de [cash] frente al [limit]. */
export function limitStatus(
  cash: number,
  limit: number,
  warnPercent: number,
): CashLimitStatusDto {
  const level =
    cash >= limit
      ? CashLimitLevel.REACHED
      : cash >= (limit * warnPercent) / 100
        ? CashLimitLevel.WARNING
        : CashLimitLevel.OK;
  return {
    cash,
    percent: Math.round((cash / limit) * 100),
    level,
    remaining: round2(Math.max(0, limit - cash)),
  };
}

/** Datos del tope ya cargados, para no volver a pedirlos en cada paso. */
interface Settings {
  limit: number;
  warnPercent: number;
}

/**
 * Tope de efectivo por negocio. Mide el efectivo que hay en la caja (o turno)
 * abierta: base + cobros en efectivo + ingresos − pagos en efectivo − retiros.
 * Al pasar el porcentaje de aviso y al llegar al tope avisa al administrador;
 * al llegar al tope rechaza los cobros en efectivo hasta que se haga una
 * recogida (un retiro). El cobro que cruza el tope sí se acepta.
 */
@Injectable()
export class CashLimitService {
  private readonly logger = new Logger(CashLimitService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly businesses: BusinessesService,
    private readonly notifications: NotificationsService,
  ) {}

  async get(ownerId: string, registerId?: string): Promise<CashLimitDto> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const business = await this.prisma.business.findUniqueOrThrow({
      where: { id: businessId },
      select: { cashLimit: true, cashLimitWarnPercent: true },
    });
    const limit =
      business.cashLimit === null ? null : Number(business.cashLimit);
    const warnPercent = business.cashLimitWarnPercent;
    const cash =
      limit === null ? null : await this.cashOnHand(businessId, registerId);
    return {
      limit,
      warnPercent,
      status:
        limit === null || cash === null
          ? null
          : limitStatus(cash, limit, warnPercent),
    };
  }

  async update(
    ownerId: string,
    dto: UpdateCashLimitDto,
  ): Promise<CashLimitDto> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    await this.prisma.business.update({
      where: { id: businessId },
      data: {
        cashLimit: dto.limit,
        ...(dto.warnPercent === undefined
          ? {}
          : { cashLimitWarnPercent: dto.warnPercent }),
      },
    });
    return this.get(ownerId);
  }

  /**
   * Se llama antes de registrar un cobro. Si es en efectivo y la caja ya está
   * en el tope, lo rechaza. Devuelve el nivel previo (para avisar al cruzarlo
   * en [afterCollect]) o null si no aplica (no es efectivo, no hay tope o no
   * hay caja abierta).
   */
  async assertCanCollect(
    businessId: string,
    registerId: string | null,
    methodCode: string,
  ): Promise<CashLimitLevel | null> {
    if (methodCode !== CASH_METHOD) return null;
    const settings = await this.settings(businessId);
    if (!settings) return null;
    const cash = await this.cashOnHand(businessId, registerId);
    if (cash === null) return null;
    const status = limitStatus(cash, settings.limit, settings.warnPercent);
    if (status.level === CashLimitLevel.REACHED) {
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        code: 'CASH_LIMIT_REACHED',
        message: `La caja llegó al tope de efectivo (${cop(settings.limit)}). Haz una recogida de dinero para seguir cobrando en efectivo.`,
        limit: settings.limit,
        cash,
      });
    }
    return status.level;
  }

  /**
   * Se llama después de guardar el cobro: si la caja subió de nivel (aviso o
   * tope) lo avisa al administrador. Nunca lanza error: el cobro ya está hecho.
   */
  async afterCollect(
    businessId: string,
    registerId: string | null,
    before: CashLimitLevel | null,
  ): Promise<void> {
    if (before === null) return;
    try {
      const settings = await this.settings(businessId);
      if (!settings) return;
      const cash = await this.cashOnHand(businessId, registerId);
      if (cash === null) return;
      const status = limitStatus(cash, settings.limit, settings.warnPercent);
      if (RANK[status.level] <= RANK[before]) return;
      await this.notifications.notifyCashLimit({
        businessId,
        level: status.level as CashLimitLevel.WARNING | CashLimitLevel.REACHED,
        cash,
        limit: settings.limit,
        percent: status.percent,
        registerId,
        registerName: registerId ? await this.registerName(registerId) : null,
      });
    } catch (error) {
      this.logger.error(
        `No se pudo avisar del tope de caja: ${(error as Error).message}`,
      );
    }
  }

  private async registerName(registerId: string): Promise<string | null> {
    const register = await this.prisma.cashRegister.findUnique({
      where: { id: registerId },
      select: { name: true },
    });
    return register?.name ?? null;
  }

  private async settings(businessId: string): Promise<Settings | null> {
    const business = await this.prisma.business.findUnique({
      where: { id: businessId },
      select: { cashLimit: true, cashLimitWarnPercent: true },
    });
    if (!business || business.cashLimit === null) return null;
    return {
      limit: Number(business.cashLimit),
      warnPercent: business.cashLimitWarnPercent || DEFAULT_WARN_PERCENT,
    };
  }

  /**
   * Efectivo que hay ahora en la caja abierta: la del turno activo si se
   * indica [registerId], o la caja única. null si no hay caja abierta.
   */
  private async cashOnHand(
    businessId: string,
    registerId: string | null | undefined,
  ): Promise<number | null> {
    const cashPayments = (where: object, from: Date) =>
      this.prisma.payment.aggregate({
        _sum: { amount: true },
        where: {
          ...where,
          status: PaymentStatus.APPROVED,
          method: { code: CASH_METHOD },
          receivedAt: { gte: from },
        },
      });

    if (registerId) {
      const shift = await this.prisma.cashShift.findFirst({
        where: {
          closedAt: null,
          session: { registerId, businessId, closedAt: null },
        },
        include: {
          expenses: {
            where: { voidedAt: null, method: { code: CASH_METHOD } },
            select: { amount: true },
          },
          movements: {
            where: { voidedAt: null },
            select: { type: true, amount: true },
          },
        },
      });
      if (!shift) return null;
      const paid = await cashPayments({ registerId }, shift.openedAt);
      return total(
        Number(shift.openingCash),
        Number(paid._sum.amount ?? 0),
        shift.expenses,
        shift.movements,
      );
    }

    const session = await this.prisma.cashSession.findFirst({
      where: { businessId, closedAt: null },
      include: {
        expenses: {
          where: { voidedAt: null, method: { code: CASH_METHOD } },
          select: { amount: true },
        },
        movements: {
          where: { voidedAt: null },
          select: { type: true, amount: true },
        },
      },
    });
    if (!session) return null;
    const paid = await cashPayments({ businessId }, session.openedAt);
    return total(
      Number(session.openingCash),
      Number(paid._sum.amount ?? 0),
      session.expenses,
      session.movements,
    );
  }
}

/** Base + cobros en efectivo + ingresos − pagos en efectivo − retiros. */
function total(
  opening: number,
  collected: number,
  expenses: { amount: unknown }[],
  movements: { type: CashMovementType; amount: unknown }[],
): number {
  let cash = opening + collected;
  for (const e of expenses) cash -= Number(e.amount);
  for (const m of movements) {
    cash += (m.type === CashMovementType.INGRESO ? 1 : -1) * Number(m.amount);
  }
  return round2(cash);
}

function cop(value: number): string {
  return `$${Math.round(value).toLocaleString('es-CO')}`;
}
