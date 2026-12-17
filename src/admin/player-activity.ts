import {
  CouponCardStatus,
  PaymentStatus,
  ReservationStatus,
  SaleStatus,
  type Sport,
} from '../generated/prisma/enums.js';
import type { Prisma } from '../generated/prisma/client.js';
import type {
  PlayerActivityDto,
  PlayerBusinessStatDto,
  PlayerCouponDto,
  PlayerReservationDto,
} from './dto/admin.dto.js';

/** Reservas de las que se calcula la actividad: las del jugador o las de su ficha de cliente. */
export const activityReservationSelect = {
  id: true,
  playerId: true,
  status: true,
  source: true,
  start: true,
  end: true,
  createdAt: true,
  totalPrice: true,
  consumptionsTotal: true,
  businessId: true,
  business: { select: { name: true } },
  court: { select: { id: true, name: true, sport: true } },
  customer: { select: { userId: true } },
  payments: {
    where: { status: PaymentStatus.APPROVED },
    select: { id: true, amount: true },
  },
  sales: {
    where: { status: SaleStatus.ACTIVE },
    select: {
      id: true,
      total: true,
      payments: {
        where: { status: PaymentStatus.APPROVED },
        select: { id: true, amount: true },
      },
    },
  },
} satisfies Prisma.ReservationSelect;

export type ActivityReservation = Prisma.ReservationGetPayload<{
  select: typeof activityReservationSelect;
}>;

export const activityCouponSelect = {
  id: true,
  status: true,
  cycle: true,
  customer: { select: { userId: true } },
  coupon: {
    select: {
      name: true,
      requiredReservations: true,
      rewardDescription: true,
      business: { select: { name: true } },
    },
  },
  _count: { select: { stamps: true } },
} satisfies Prisma.CouponCardSelect;

export type ActivityCouponCard = Prisma.CouponCardGetPayload<{
  select: typeof activityCouponSelect;
}>;

/** Dónde buscar las reservas y bonos de un conjunto de jugadores. */
export function reservationsOfPlayers(
  ids: string[],
): Prisma.ReservationWhereInput {
  return {
    OR: [{ playerId: { in: ids } }, { customer: { userId: { in: ids } } }],
  };
}

export function cardsOfPlayers(ids: string[]): Prisma.CouponCardWhereInput {
  return { customer: { userId: { in: ids } } };
}

/** A qué jugadores cuenta una reserva (la cuenta que reservó y/o la ficha vinculada). */
function ownersOf(r: ActivityReservation, ids: Set<string>): string[] {
  const owners = new Set<string>();
  if (r.playerId && ids.has(r.playerId)) owners.add(r.playerId);
  const linked = r.customer?.userId;
  if (linked && ids.has(linked)) owners.add(linked);
  return [...owners];
}

/** Jugada = completada, o confirmada cuyo turno ya terminó. */
export function isPlayed(r: ActivityReservation, now: Date): boolean {
  return (
    r.status === ReservationStatus.COMPLETED ||
    (r.status === ReservationStatus.CONFIRMED && r.end <= now)
  );
}

const num = (d: { toString(): string } | number) => Number(d.toString());

function mostFrequent<T>(
  items: T[],
  key: (item: T) => string,
): { key: string; item: T; count: number } | null {
  const counts = new Map<string, { item: T; count: number }>();
  for (const item of items) {
    const k = key(item);
    const entry = counts.get(k);
    if (entry) entry.count += 1;
    else counts.set(k, { item, count: 1 });
  }
  let best: { key: string; item: T; count: number } | null = null;
  for (const [k, v] of counts) {
    if (!best || v.count > best.count) best = { key: k, ...v };
  }
  return best;
}

/** Suma de pagos aprobados de la reserva y de sus ventas, sin contar dos veces el mismo pago. */
function paidOf(r: ActivityReservation): number {
  const seen = new Map<string, number>();
  for (const p of r.payments) seen.set(p.id, num(p.amount));
  for (const s of r.sales)
    for (const p of s.payments) seen.set(p.id, num(p.amount));
  let total = 0;
  for (const v of seen.values()) total += v;
  return total;
}

export function emptyActivity(lastLoginAt: Date | null): PlayerActivityDto {
  return {
    reservations: { total: 0, played: 0, upcoming: 0, cancelled: 0, noShow: 0 },
    lastReservationAt: null,
    lastLoginAt,
    lastActivityAt: lastLoginAt,
    consumptions: { sales: 0, total: 0 },
    coupons: { inProgress: 0, earned: 0, redeemed: 0 },
    totalPaid: 0,
    favoriteBusiness: null,
    favoriteCourt: null,
    favoriteSport: null,
  };
}

/** Resumen de actividad de cada jugador a partir de sus reservas y tarjetas de bono. */
export function summarizeActivity(
  users: { id: string; lastLoginAt: Date | null }[],
  reservations: ActivityReservation[],
  cards: ActivityCouponCard[],
  now: Date,
): Map<string, PlayerActivityDto> {
  const ids = new Set(users.map((u) => u.id));
  const byUser = new Map<string, ActivityReservation[]>();
  for (const r of reservations) {
    for (const id of ownersOf(r, ids)) {
      const list = byUser.get(id) ?? [];
      list.push(r);
      byUser.set(id, list);
    }
  }
  const cardsByUser = new Map<string, ActivityCouponCard[]>();
  for (const c of cards) {
    const id = c.customer.userId;
    if (!id || !ids.has(id)) continue;
    const list = cardsByUser.get(id) ?? [];
    list.push(c);
    cardsByUser.set(id, list);
  }

  const result = new Map<string, PlayerActivityDto>();
  for (const u of users) {
    const mine = byUser.get(u.id) ?? [];
    const out = emptyActivity(u.lastLoginAt);
    const played = mine.filter((r) => isPlayed(r, now));
    const valid = mine.filter(
      (r) =>
        r.status !== ReservationStatus.CANCELLED &&
        r.status !== ReservationStatus.NO_SHOW,
    );

    out.reservations = {
      total: mine.length,
      played: played.length,
      upcoming: valid.filter((r) => r.end > now).length,
      cancelled: mine.filter((r) => r.status === ReservationStatus.CANCELLED)
        .length,
      noShow: mine.filter((r) => r.status === ReservationStatus.NO_SHOW).length,
    };

    // Última reserva que ya empezó (no una futura) y no se canceló.
    const started = valid.filter((r) => r.start <= now);
    out.lastReservationAt = started.reduce<Date | null>(
      (max, r) => (!max || r.start > max ? r.start : max),
      null,
    );
    const lastCreated = mine.reduce<Date | null>(
      (max, r) => (!max || r.createdAt > max ? r.createdAt : max),
      null,
    );
    out.lastActivityAt =
      [u.lastLoginAt, lastCreated]
        .filter((d): d is Date => d !== null)
        .sort((a, b) => b.getTime() - a.getTime())[0] ?? null;

    // Consumos: ventas activas cargadas a sus reservas (sin las canceladas).
    for (const r of valid) {
      out.consumptions.sales += r.sales.length;
      out.consumptions.total += r.sales.reduce(
        (acc, s) => acc + num(s.total),
        0,
      );
    }
    out.totalPaid = mine.reduce((acc, r) => acc + paidOf(r), 0);

    for (const c of cardsByUser.get(u.id) ?? []) {
      if (c.status === CouponCardStatus.EARNED) out.coupons.earned += 1;
      else if (c.status === CouponCardStatus.REDEEMED)
        out.coupons.redeemed += 1;
      else out.coupons.inProgress += 1;
    }

    // Favoritos: lo que más ha jugado; si aún no juega nada, lo que más ha reservado.
    const basis = played.length > 0 ? played : valid;
    const business = mostFrequent(basis, (r) => r.businessId);
    if (business)
      out.favoriteBusiness = {
        id: business.key,
        name: business.item.business.name,
        reservations: business.count,
      };
    const court = mostFrequent(basis, (r) => r.court.id);
    if (court)
      out.favoriteCourt = {
        id: court.key,
        name: court.item.court.name,
        businessName: court.item.business.name,
        reservations: court.count,
      };
    const sport = mostFrequent(basis, (r) => r.court.sport);
    if (sport)
      out.favoriteSport = {
        sport: sport.item.court.sport as Sport,
        reservations: sport.count,
      };

    result.set(u.id, out);
  }
  return result;
}

/** Reservas del jugador por negocio, de la que más tiene a la que menos. */
export function businessBreakdown(
  reservations: ActivityReservation[],
  now: Date,
): PlayerBusinessStatDto[] {
  const map = new Map<string, PlayerBusinessStatDto>();
  for (const r of reservations) {
    const row = map.get(r.businessId) ?? {
      id: r.businessId,
      name: r.business.name,
      reservations: 0,
      played: 0,
      paid: 0,
    };
    row.reservations += 1;
    if (isPlayed(r, now)) row.played += 1;
    row.paid += paidOf(r);
    map.set(r.businessId, row);
  }
  return [...map.values()].sort(
    (a, b) => b.played - a.played || b.reservations - a.reservations,
  );
}

export function toReservationDto(r: ActivityReservation): PlayerReservationDto {
  return {
    id: r.id,
    start: r.start,
    end: r.end,
    status: r.status,
    source: r.source,
    businessName: r.business.name,
    courtName: r.court.name,
    sport: r.court.sport,
    totalPrice: num(r.totalPrice),
    consumptionsTotal: num(r.consumptionsTotal),
  };
}

export function toCouponDto(c: ActivityCouponCard): PlayerCouponDto {
  return {
    id: c.id,
    couponName: c.coupon.name,
    businessName: c.coupon.business.name,
    status: c.status,
    cycle: c.cycle,
    stamps: c._count.stamps,
    required: c.coupon.requiredReservations,
    rewardDescription: c.coupon.rewardDescription,
  };
}
