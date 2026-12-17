import { describe, expect, it } from 'vitest';
import {
  CouponCardStatus,
  ReservationSource,
  ReservationStatus,
} from '../generated/prisma/enums.js';
import {
  summarizeActivity,
  type ActivityCouponCard,
  type ActivityReservation,
} from './player-activity.js';

const NOW = new Date('2026-12-17T12:00:00Z');
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000);

function reservation(
  over: Partial<ActivityReservation> & { id: string },
): ActivityReservation {
  return {
    playerId: 'u1',
    status: ReservationStatus.COMPLETED,
    source: ReservationSource.WEB,
    start: day(-3),
    end: day(-3),
    createdAt: day(-5),
    totalPrice: '50000',
    consumptionsTotal: '0',
    businessId: 'b1',
    business: { name: 'Sede Norte' },
    court: { id: 'c1', name: 'Cancha 1', sport: 'FUTBOL' },
    customer: null,
    payments: [],
    sales: [],
    ...over,
  } as unknown as ActivityReservation;
}

describe('summarizeActivity', () => {
  it('cuenta reservas, favoritos, consumos y pagos sin duplicar', () => {
    const rs = [
      reservation({ id: 'r1' }),
      reservation({
        id: 'r2',
        payments: [{ id: 'p1', amount: '50000' }] as never,
        sales: [
          {
            id: 's1',
            total: '8000',
            payments: [
              { id: 'p1', amount: '50000' },
              { id: 'p2', amount: '8000' },
            ],
          },
        ] as never,
      }),
      reservation({
        id: 'r3',
        businessId: 'b2',
        business: { name: 'Sede Sur' } as never,
        status: ReservationStatus.CANCELLED,
      }),
      reservation({
        id: 'r4',
        start: day(2),
        end: day(2),
        status: ReservationStatus.CONFIRMED,
      }),
      // Reserva de una ficha de cliente vinculada, sin playerId.
      reservation({
        id: 'r5',
        playerId: null,
        customer: { userId: 'u1' } as never,
      }),
    ];
    const cards = [
      { id: 'k1', status: CouponCardStatus.EARNED, customer: { userId: 'u1' } },
      {
        id: 'k2',
        status: CouponCardStatus.REDEEMED,
        customer: { userId: 'u1' },
      },
    ] as unknown as ActivityCouponCard[];

    const a = summarizeActivity(
      [{ id: 'u1', lastLoginAt: day(-1) }],
      rs,
      cards,
      NOW,
    ).get('u1')!;

    expect(a.reservations).toEqual({
      total: 5,
      played: 3,
      upcoming: 1,
      cancelled: 1,
      noShow: 0,
    });
    expect(a.favoriteBusiness).toEqual({
      id: 'b1',
      name: 'Sede Norte',
      reservations: 3,
    });
    expect(a.favoriteSport).toEqual({ sport: 'FUTBOL', reservations: 3 });
    expect(a.consumptions).toEqual({ sales: 1, total: 8000 });
    expect(a.totalPaid).toBe(58000); // p1 se cuenta una sola vez
    expect(a.coupons).toEqual({ inProgress: 0, earned: 1, redeemed: 1 });
    expect(a.lastLoginAt).toEqual(day(-1));
  });

  it('un jugador sin reservas queda en ceros', () => {
    const a = summarizeActivity(
      [{ id: 'u2', lastLoginAt: null }],
      [],
      [],
      NOW,
    ).get('u2')!;
    expect(a.reservations.total).toBe(0);
    expect(a.favoriteBusiness).toBeNull();
    expect(a.lastActivityAt).toBeNull();
  });
});
