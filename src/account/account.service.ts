import { Injectable, NotFoundException } from '@nestjs/common';
import {
  GRACE_DAYS,
  isSubscriptionUsable,
  planPeriodOf,
  trialStatusOf,
} from '../common/trial.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { UserRole } from '../generated/prisma/enums.js';
import {
  monthlyBill,
  salesModuleListPrice,
  subscriptionTerms,
} from '../common/plan-pricing.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  BusinessAccountDto,
  PlanBenefitDto,
  SubscriptionDto,
} from './dto/account.dto.js';

const ROLE_LABELS: Record<UserRole, string> = {
  SUPER_ADMIN: 'Super administrador',
  ADMIN_NEGOCIO: 'Administrador del negocio',
  JUGADOR: 'Jugador',
};

@Injectable()
export class AccountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async getAccount(userId: string): Promise<BusinessAccountDto> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        business: {
          include: {
            subscription: { include: { plan: true } },
            _count: { select: { courts: { where: { isActive: true } } } },
          },
        },
      },
    });
    if (!user) throw new NotFoundException('El usuario ya no existe');

    const subscription = user.business?.subscription;
    let subscriptionDto: SubscriptionDto | null = null;
    if (user.business && subscription) {
      const terms = subscriptionTerms(subscription);
      const nextPlan = await this.prisma.plan.findFirst({
        where: { monthlyPrice: { gt: terms.monthlyPrice } },
        orderBy: [{ monthlyPrice: 'asc' }, { courtLimit: 'asc' }],
        select: { name: true },
      });
      subscriptionDto = {
        planName: subscription.plan.name,
        monthlyPrice: terms.monthlyPrice,
        ...monthlyBill(
          terms.monthlyPrice,
          user.business.salesModuleEnabled,
          await salesModuleListPrice(this.prisma),
          subscription,
        ),
        since: subscription.since,
        nextPayment: subscription.nextPayment,
        courtLimit: terms.courtLimit,
        courtsInUse: user.business._count.courts,
        benefits: parseBenefits(subscription.plan.benefits),
        isActive: isSubscriptionUsable(subscription),
        autoBilling: subscription.autoBilling,
        ...trialStatusOf(subscription),
        months: subscription.months,
        ...planPeriodOf(subscription),
        nextPlanName: nextPlan?.name ?? null,
      };
      await this.noticeExpiringPlan(user.business.id, subscription);
    }

    return {
      admin: {
        fullName: user.displayName,
        email: user.email,
        phone: user.phone,
        roleLabel: ROLE_LABELS[user.role],
        verified: user.verified,
      },
      subscription: subscriptionDto,
      modules: {
        sales: {
          enabled: user.business?.salesModuleEnabled ?? false,
          enabledAt: user.business?.salesModuleEnabledAt ?? null,
        },
      },
    };
  }

  /**
   * Avisa una sola vez por periodo que el plan de pago vence en 3 días o menos
   * (o ya venció). Se revisa al consultar la cuenta: la app lo hace al abrir.
   */
  private async noticeExpiringPlan(
    businessId: string,
    subscription: {
      id: string;
      trialEndsAt: Date | null;
      nextPayment: Date;
      expiryNoticeAt: Date | null;
      isActive: boolean;
      plan: { name: string };
    },
  ): Promise<void> {
    const { planDaysLeft, planExpired, graceEndsAt } =
      planPeriodOf(subscription);
    if (
      planDaysLeft === null ||
      planDaysLeft > GRACE_DAYS ||
      planExpired ||
      !subscription.isActive ||
      subscription.expiryNoticeAt
    ) {
      return;
    }
    // updateMany con expiryNoticeAt null en el filtro evita avisar dos veces en paralelo.
    const { count } = await this.prisma.subscription.updateMany({
      where: { id: subscription.id, expiryNoticeAt: null },
      data: { expiryNoticeAt: new Date() },
    });
    if (count === 0) return;
    await this.notifications.notifySubscriptionExpiring({
      businessId,
      planName: subscription.plan.name,
      endsAt: subscription.nextPayment,
      graceEndsAt: graceEndsAt!,
    });
  }
}

/** Los beneficios se guardan como JSON; se descartan entradas mal formadas. */
function parseBenefits(value: unknown): PlanBenefitDto[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is PlanBenefitDto =>
      typeof item === 'object' &&
      item !== null &&
      typeof (item as PlanBenefitDto).title === 'string' &&
      typeof (item as PlanBenefitDto).detail === 'string',
  );
}
