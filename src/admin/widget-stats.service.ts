import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ReservationStatus, UserRole } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';

const DAY_MS = 24 * 60 * 60 * 1000;
export const WIDGET_SERIES_DAYS = 14;
const EXPIRING_DAYS = 3;
const CACHE_MS = 60_000;

export interface WidgetCountsDto {
  total: number;
  today: number;
  week: number;
}

export interface WidgetStatsDto {
  generatedAt: string;
  users: WidgetCountsDto & { players: number; owners: number };
  businesses: WidgetCountsDto & {
    trial: number;
    paid: number;
    expiringSoon: number;
    expiringNames: string[];
  };
  /** Reservas creadas hoy (no la fecha de juego), sin las canceladas. */
  reservationsToday: number;
  lastBusiness: { name: string; city: string | null; createdAt: string } | null;
  /** Altas por día (hora local), del más antiguo al de hoy. */
  series: { date: string; users: number; businesses: number }[];
}

/** "-05:00" → -300. */
export function offsetMinutes(utcOffset: string): number {
  const sign = utcOffset.startsWith('-') ? -1 : 1;
  const [h, m] = utcOffset.slice(1).split(':').map(Number);
  return sign * (h * 60 + m);
}

/** Inicio (00:00 local) del día de `now` en la zona indicada, como instante UTC. */
export function startOfLocalDay(now: Date, utcOffset: string): Date {
  const local = new Date(now.getTime() + offsetMinutes(utcOffset) * 60_000);
  const day = local.toISOString().slice(0, 10);
  return new Date(`${day}T00:00:00.000${utcOffset}`);
}

/** Los últimos `count` días locales (YYYY-MM-DD), del más antiguo al de hoy. */
export function lastLocalDays(
  now: Date,
  utcOffset: string,
  count: number,
): string[] {
  const today = startOfLocalDay(now, utcOffset).getTime();
  const shift = offsetMinutes(utcOffset) * 60_000;
  return Array.from({ length: count }, (_, i) =>
    new Date(today + shift - (count - 1 - i) * DAY_MS)
      .toISOString()
      .slice(0, 10),
  );
}

@Injectable()
export class WidgetStatsService {
  private readonly utcOffset: string;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.utcOffset = config.getOrThrow<string>('APP_UTC_OFFSET');
  }

  private cache: { at: number; data: Promise<WidgetStatsDto> } | null = null;

  /** Los conteos se recalculan como mucho una vez por minuto, sin importar cuántos refrescos lleguen. */
  async getStats(now = new Date()): Promise<WidgetStatsDto> {
    if (this.cache && now.getTime() - this.cache.at < CACHE_MS) {
      return this.cache.data;
    }
    const data = this.compute(now);
    this.cache = { at: now.getTime(), data };
    // Si falla, no se queda guardado el error: el siguiente refresco reintenta.
    data.catch(() => {
      if (this.cache?.data === data) this.cache = null;
    });
    return data;
  }

  private async compute(now: Date): Promise<WidgetStatsDto> {
    const today = startOfLocalDay(now, this.utcOffset);
    const week = new Date(today.getTime() - 6 * DAY_MS);
    const days = lastLocalDays(now, this.utcOffset, WIDGET_SERIES_DAYS);
    const since = new Date(today.getTime() - (WIDGET_SERIES_DAYS - 1) * DAY_MS);
    const soon = new Date(now.getTime() + EXPIRING_DAYS * DAY_MS);
    const shift = offsetMinutes(this.utcOffset);

    const [
      usersTotal,
      usersToday,
      usersWeek,
      players,
      owners,
      bizTotal,
      bizToday,
      bizWeek,
      trial,
      paid,
      expiring,
      expiringTotal,
      reservationsToday,
      lastBusiness,
      userDays,
      bizDays,
    ] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.user.count({ where: { createdAt: { gte: today } } }),
      this.prisma.user.count({ where: { createdAt: { gte: week } } }),
      this.prisma.user.count({ where: { role: UserRole.JUGADOR } }),
      this.prisma.user.count({ where: { role: UserRole.ADMIN_NEGOCIO } }),
      this.prisma.business.count(),
      this.prisma.business.count({ where: { createdAt: { gte: today } } }),
      this.prisma.business.count({ where: { createdAt: { gte: week } } }),
      this.prisma.subscription.count({
        where: { isActive: true, trialEndsAt: { gt: now } },
      }),
      this.prisma.subscription.count({
        where: { isActive: true, trialEndsAt: null },
      }),
      this.prisma.subscription.findMany({
        where: {
          isActive: true,
          nextPayment: { gte: now, lte: soon },
        },
        orderBy: { nextPayment: 'asc' },
        take: 3,
        select: { business: { select: { name: true } } },
      }),
      this.prisma.subscription.count({
        where: { isActive: true, nextPayment: { gte: now, lte: soon } },
      }),
      this.prisma.reservation.count({
        where: {
          createdAt: { gte: today },
          status: { not: ReservationStatus.CANCELLED },
        },
      }),
      this.prisma.business.findFirst({
        orderBy: { createdAt: 'desc' },
        select: { name: true, createdAt: true, city: { select: { name: true } } },
      }),
      this.prisma.$queryRaw<{ day: string; count: number }[]>`
        SELECT to_char("createdAt" + make_interval(mins => ${shift}::int), 'YYYY-MM-DD') AS day,
               count(*)::int AS count
        FROM "User" WHERE "createdAt" >= ${since} GROUP BY 1`,
      this.prisma.$queryRaw<{ day: string; count: number }[]>`
        SELECT to_char("createdAt" + make_interval(mins => ${shift}::int), 'YYYY-MM-DD') AS day,
               count(*)::int AS count
        FROM "Business" WHERE "createdAt" >= ${since} GROUP BY 1`,
    ]);

    const userByDay = new Map(userDays.map((r) => [r.day, r.count]));
    const bizByDay = new Map(bizDays.map((r) => [r.day, r.count]));

    return {
      generatedAt: now.toISOString(),
      users: {
        total: usersTotal,
        today: usersToday,
        week: usersWeek,
        players,
        owners,
      },
      businesses: {
        total: bizTotal,
        today: bizToday,
        week: bizWeek,
        trial,
        paid,
        expiringSoon: expiringTotal,
        expiringNames: expiring.map((s) => s.business.name),
      },
      reservationsToday,
      lastBusiness: lastBusiness && {
        name: lastBusiness.name,
        city: lastBusiness.city?.name ?? null,
        createdAt: lastBusiness.createdAt.toISOString(),
      },
      series: days.map((date) => ({
        date,
        users: userByDay.get(date) ?? 0,
        businesses: bizByDay.get(date) ?? 0,
      })),
    };
  }
}
