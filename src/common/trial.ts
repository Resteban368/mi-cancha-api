import type { Prisma } from '../generated/prisma/client.js';

/** Nombre del plan que se asigna a los negocios que se registran por su cuenta. */
export const TRIAL_PLAN_NAME = 'Prueba';
export const TRIAL_DAYS = 15;

/** Días que sigue operando un plan de pago después de su fecha de vencimiento. */
export const GRACE_DAYS = 3;

const DAY_MS = 24 * 60 * 60 * 1000;

interface SubscriptionState {
  isActive: boolean;
  trialEndsAt: Date | null;
  /** Fin del periodo pagado (en la prueba es igual a trialEndsAt). */
  nextPayment: Date;
}

/** Fin de los días de gracia de un plan de pago; null si es de prueba. */
export function graceEndsAt(
  subscription: SubscriptionState | null | undefined,
): Date | null {
  if (!subscription || subscription.trialEndsAt) return null;
  return new Date(subscription.nextPayment.getTime() + GRACE_DAYS * DAY_MS);
}

/** El plan de pago ya venció y pasaron sus días de gracia. */
export function isPlanExpired(
  subscription: SubscriptionState | null | undefined,
  now = new Date(),
): boolean {
  const end = graceEndsAt(subscription);
  return end !== null && end <= now;
}

/** El plan de pago venció pero todavía está en sus días de gracia. */
export function isInGrace(
  subscription: SubscriptionState | null | undefined,
  now = new Date(),
): boolean {
  return (
    !!subscription &&
    !subscription.trialEndsAt &&
    subscription.nextPayment <= now &&
    !isPlanExpired(subscription, now)
  );
}

/** La prueba gratuita ya venció. */
export function isTrialExpired(
  subscription: SubscriptionState | null | undefined,
  now = new Date(),
): boolean {
  return !!subscription?.trialEndsAt && subscription.trialEndsAt <= now;
}

/**
 * El negocio puede operar: plan activo, sin prueba vencida y, si es de pago,
 * dentro de su periodo o de los días de gracia.
 */
export function isSubscriptionUsable(
  subscription: SubscriptionState | null | undefined,
  now = new Date(),
): boolean {
  return (
    !!subscription?.isActive &&
    !isTrialExpired(subscription, now) &&
    !isPlanExpired(subscription, now)
  );
}

/** Lo mismo que isSubscriptionUsable, para usarlo dentro de un where de Prisma. */
export function usableSubscriptionWhere(
  now = new Date(),
): Prisma.SubscriptionWhereInput {
  return {
    isActive: true,
    OR: [
      { trialEndsAt: { gt: now } },
      {
        trialEndsAt: null,
        nextPayment: { gt: new Date(now.getTime() - GRACE_DAYS * DAY_MS) },
      },
    ],
  };
}

export interface PlanPeriodStatus {
  /** Días que le quedan al plan de pago (0 si vence hoy o está en gracia); null si es de prueba. */
  planDaysLeft: number | null;
  /** El plan de pago venció y está en sus días de gracia: todavía opera. */
  inGrace: boolean;
  /** Hasta cuándo opera en gracia; null si es de prueba. */
  graceEndsAt: Date | null;
  /** Venció y pasó la gracia: solo consulta hasta renovar. */
  planExpired: boolean;
}

/** Cuánto le queda al periodo de un plan de pago (la prueba tiene su propio estado). */
export function planPeriodOf(
  subscription: SubscriptionState | null | undefined,
  now = new Date(),
): PlanPeriodStatus {
  if (!subscription || subscription.trialEndsAt) {
    return {
      planDaysLeft: null,
      inGrace: false,
      graceEndsAt: null,
      planExpired: false,
    };
  }
  return {
    planDaysLeft: Math.max(
      0,
      Math.ceil((subscription.nextPayment.getTime() - now.getTime()) / DAY_MS),
    ),
    inGrace: isInGrace(subscription, now),
    graceEndsAt: graceEndsAt(subscription),
    planExpired: isPlanExpired(subscription, now),
  };
}

export interface TrialStatus {
  trialEndsAt: Date | null;
  /** Días que le quedan (0 si vence hoy o ya venció); null si no es una prueba. */
  trialDaysLeft: number | null;
  trialExpired: boolean;
}

export function trialStatusOf(
  subscription: { trialEndsAt: Date | null } | null | undefined,
  now = new Date(),
): TrialStatus {
  const endsAt = subscription?.trialEndsAt ?? null;
  if (!endsAt) {
    return { trialEndsAt: null, trialDaysLeft: null, trialExpired: false };
  }
  return {
    trialEndsAt: endsAt,
    trialDaysLeft: Math.max(
      0,
      Math.ceil((endsAt.getTime() - now.getTime()) / DAY_MS),
    ),
    trialExpired: endsAt <= now,
  };
}

/** Crea la suscripción de prueba de un negocio nuevo (15 días con el plan «Prueba»). */
export async function createTrialSubscription(
  tx: Prisma.TransactionClient,
  businessId: string,
): Promise<void> {
  const plan = await tx.plan.findUnique({ where: { name: TRIAL_PLAN_NAME } });
  if (!plan) return;
  const trialEndsAt = new Date(Date.now() + TRIAL_DAYS * DAY_MS);
  await tx.subscription.create({
    data: {
      businessId,
      planId: plan.id,
      nextPayment: trialEndsAt,
      trialEndsAt,
      autoBilling: false,
    },
  });
}
