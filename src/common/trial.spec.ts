import {
  GRACE_DAYS,
  graceEndsAt,
  isInGrace,
  isPlanExpired,
  isSubscriptionUsable,
  isTrialExpired,
  planPeriodOf,
  trialStatusOf,
  usableSubscriptionWhere,
} from './trial.js';

const now = new Date('2026-10-25T12:00:00Z');
const inDays = (n: number) => new Date(now.getTime() + n * 24 * 60 * 60 * 1000);

describe('prueba gratuita', () => {
  it('un plan de pago no tiene prueba ni vence', () => {
    const sub = { isActive: true, trialEndsAt: null, nextPayment: inDays(10) };
    expect(isTrialExpired(sub, now)).toBe(false);
    expect(isSubscriptionUsable(sub, now)).toBe(true);
    expect(trialStatusOf(sub, now)).toEqual({
      trialEndsAt: null,
      trialDaysLeft: null,
      trialExpired: false,
    });
  });

  it('con la prueba vigente se puede operar y cuenta los días que faltan', () => {
    const sub = {
      isActive: true,
      trialEndsAt: inDays(14.2),
      nextPayment: inDays(14.2),
    };
    expect(isSubscriptionUsable(sub, now)).toBe(true);
    expect(trialStatusOf(sub, now)).toMatchObject({
      trialDaysLeft: 15,
      trialExpired: false,
    });
  });

  it('vencida la fecha deja de ser utilizable y los días quedan en 0', () => {
    const sub = {
      isActive: true,
      trialEndsAt: inDays(-1),
      nextPayment: inDays(-1),
    };
    expect(isTrialExpired(sub, now)).toBe(true);
    expect(isSubscriptionUsable(sub, now)).toBe(false);
    expect(trialStatusOf(sub, now)).toMatchObject({
      trialDaysLeft: 0,
      trialExpired: true,
    });
  });

  it('un plan suspendido no es utilizable aunque la prueba no haya vencido', () => {
    expect(
      isSubscriptionUsable(
        { isActive: false, trialEndsAt: inDays(3), nextPayment: inDays(3) },
        now,
      ),
    ).toBe(false);
    expect(isSubscriptionUsable(null, now)).toBe(false);
  });
});

describe('plan de pago: vigencia y días de gracia', () => {
  const paid = (nextPayment: Date, isActive = true) => ({
    isActive,
    trialEndsAt: null,
    nextPayment,
  });

  it('la gracia son 3 días', () => {
    expect(GRACE_DAYS).toBe(3);
    expect(graceEndsAt(paid(inDays(0)))).toEqual(inDays(3));
    expect(
      graceEndsAt({ ...paid(inDays(0)), trialEndsAt: inDays(5) }),
    ).toBeNull();
  });

  it('vigente: opera y no está en gracia', () => {
    const sub = paid(inDays(10));
    expect(isSubscriptionUsable(sub, now)).toBe(true);
    expect(isInGrace(sub, now)).toBe(false);
    expect(isPlanExpired(sub, now)).toBe(false);
    expect(planPeriodOf(sub, now)).toMatchObject({
      planDaysLeft: 10,
      inGrace: false,
      planExpired: false,
    });
  });

  it('vencido hace 1 día: sigue operando en gracia', () => {
    const sub = paid(inDays(-1));
    expect(isSubscriptionUsable(sub, now)).toBe(true);
    expect(isInGrace(sub, now)).toBe(true);
    expect(isPlanExpired(sub, now)).toBe(false);
    expect(planPeriodOf(sub, now)).toMatchObject({
      planDaysLeft: 0,
      inGrace: true,
      graceEndsAt: inDays(2),
    });
  });

  it('pasados los 3 días de gracia queda sin plan', () => {
    const sub = paid(inDays(-3));
    expect(isPlanExpired(sub, now)).toBe(true);
    expect(isSubscriptionUsable(sub, now)).toBe(false);
    expect(isInGrace(sub, now)).toBe(false);
    expect(planPeriodOf(sub, now).planExpired).toBe(true);
  });

  it('justo antes de terminar la gracia todavía opera', () => {
    const almost = paid(new Date(now.getTime() - 3 * 86_400_000 + 1000));
    expect(isSubscriptionUsable(almost, now)).toBe(true);
  });

  it('suspendido a mano no opera aunque esté vigente', () => {
    expect(isSubscriptionUsable(paid(inDays(10), false), now)).toBe(false);
  });

  it('la prueba no tiene gracia ni estado de plan de pago', () => {
    expect(
      planPeriodOf(
        { isActive: true, trialEndsAt: inDays(5), nextPayment: inDays(5) },
        now,
      ),
    ).toEqual({
      planDaysLeft: null,
      inGrace: false,
      graceEndsAt: null,
      planExpired: false,
    });
  });

  it('el filtro de Prisma deja pasar la prueba vigente y el plan en periodo o gracia', () => {
    expect(usableSubscriptionWhere(now)).toEqual({
      isActive: true,
      OR: [
        { trialEndsAt: { gt: now } },
        { trialEndsAt: null, nextPayment: { gt: inDays(-GRACE_DAYS) } },
      ],
    });
  });
});
