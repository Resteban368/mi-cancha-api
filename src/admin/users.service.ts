import { Injectable, NotFoundException } from '@nestjs/common';
import { UserRole } from '../generated/prisma/enums.js';
import { Page, pageArgs } from '../common/dto/page.dto.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  AdminUserDto,
  DeleteUsersResultDto,
  PlayerActivityDto,
  PlayerDetailDto,
  UsersQueryDto,
} from './dto/admin.dto.js';
import {
  activityCouponSelect,
  activityReservationSelect,
  businessBreakdown,
  cardsOfPlayers,
  emptyActivity,
  reservationsOfPlayers,
  summarizeActivity,
  toCouponDto,
  toReservationDto,
} from './player-activity.js';

const userInclude = {
  business: { select: { name: true } },
} satisfies Prisma.UserInclude;

type UserRecord = Prisma.UserGetPayload<{ include: typeof userInclude }>;

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(query: UsersQueryDto): Promise<Page<AdminUserDto>> {
    const search = query.search?.trim();
    // Filtrar u ordenar por actividad solo tiene sentido entre jugadores.
    const byActivity =
      query.activity !== undefined ||
      (query.sort !== undefined && query.sort !== 'recent');
    const where: Prisma.UserWhereInput = {
      role: byActivity ? UserRole.JUGADOR : query.role,
      ...(query.banned === undefined
        ? {}
        : { bannedAt: query.banned ? { not: null } : null }),
      ...(search && {
        OR: [
          { displayName: { contains: search, mode: 'insensitive' } },
          { email: { contains: search, mode: 'insensitive' } },
          { phone: { contains: search } },
        ],
      }),
    };

    if (byActivity) return this.findByActivity(query, where);

    const [items, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        include: userInclude,
        orderBy: { createdAt: 'desc' },
        ...pageArgs(query),
      }),
      this.prisma.user.count({ where }),
    ]);
    const activity = await this.activityOf(
      items.filter((u) => u.role === UserRole.JUGADOR),
    );
    return {
      items: items.map((u) => toAdminUserDto(u, activity.get(u.id) ?? null)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * Con filtro u orden por actividad hay que calcularla para todos los jugadores que cumplen el
   * resto de filtros, y recién después filtrar, ordenar y paginar.
   */
  private async findByActivity(
    query: UsersQueryDto,
    where: Prisma.UserWhereInput,
  ): Promise<Page<AdminUserDto>> {
    const users = await this.prisma.user.findMany({
      where,
      include: userInclude,
      orderBy: { createdAt: 'desc' },
    });
    const activity = await this.activityOf(users);
    const now = new Date();
    const cutoff = now.getTime() - query.inactiveDays * 86_400_000;
    const keep = users.filter((u) => {
      const a = activity.get(u.id) ?? emptyActivity(u.lastLoginAt);
      switch (query.activity) {
        case 'with_reservations':
          return a.reservations.total > 0;
        case 'without_reservations':
          return a.reservations.total === 0;
        case 'with_coupons':
          return a.coupons.earned + a.coupons.inProgress + a.coupons.redeemed > 0;
        case 'with_consumptions':
          return a.consumptions.sales > 0;
        case 'inactive':
          // Sin ingresar ni reservar en los últimos N días (o nunca).
          return (a.lastActivityAt?.getTime() ?? 0) < cutoff;
        default:
          return true;
      }
    });

    const metric = (u: UserRecord): number => {
      const a = activity.get(u.id) ?? emptyActivity(u.lastLoginAt);
      switch (query.sort) {
        case 'reservations':
          return a.reservations.total;
        case 'paid':
          return a.totalPaid;
        case 'last_activity':
          return a.lastActivityAt?.getTime() ?? 0;
        default:
          return 0;
      }
    };
    if (query.sort && query.sort !== 'recent') {
      // sort estable: a igual métrica queda el orden por alta (más nuevos primero).
      keep.sort((a, b) => metric(b) - metric(a));
    }

    const { skip, take } = pageArgs(query);
    return {
      items: keep
        .slice(skip, skip + take)
        .map((u) => toAdminUserDto(u, activity.get(u.id) ?? null)),
      total: keep.length,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /** Actividad de varios jugadores con solo dos consultas (reservas y bonos). */
  private async activityOf(
    players: { id: string; lastLoginAt: Date | null }[],
  ): Promise<Map<string, PlayerActivityDto>> {
    if (players.length === 0) return new Map();
    const ids = players.map((p) => p.id);
    const [reservations, cards] = await Promise.all([
      this.prisma.reservation.findMany({
        where: reservationsOfPlayers(ids),
        select: activityReservationSelect,
      }),
      this.prisma.couponCard.findMany({
        where: cardsOfPlayers(ids),
        select: activityCouponSelect,
      }),
    ]);
    return summarizeActivity(players, reservations, cards, new Date());
  }

  /** Ficha de actividad de un jugador: resumen, sedes, últimas reservas y bonos. */
  async playerDetail(id: string): Promise<PlayerDetailDto> {
    const user = await this.prisma.user.findFirst({
      where: { id, role: UserRole.JUGADOR },
      include: userInclude,
    });
    if (!user) throw new NotFoundException('Jugador no encontrado');
    const [reservations, cards] = await Promise.all([
      this.prisma.reservation.findMany({
        where: reservationsOfPlayers([id]),
        select: activityReservationSelect,
        orderBy: { start: 'desc' },
      }),
      this.prisma.couponCard.findMany({
        where: cardsOfPlayers([id]),
        select: activityCouponSelect,
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    const now = new Date();
    const activity =
      summarizeActivity([user], reservations, cards, now).get(id) ??
      emptyActivity(user.lastLoginAt);
    return {
      user: toAdminUserDto(user, activity),
      activity,
      businesses: businessBreakdown(reservations, now),
      recentReservations: reservations.slice(0, 15).map(toReservationDto),
      coupons: cards.map(toCouponDto),
    };
  }

  /**
   * Elimina jugadores de forma definitiva. Solo toca cuentas de jugador: los ids de negocios o
   * super admins se ignoran. Sus reservas se conservan en el negocio, sin vínculo a la cuenta.
   */
  async removePlayers(ids: string[]): Promise<DeleteUsersResultDto> {
    const { count } = await this.prisma.user.deleteMany({
      where: { id: { in: ids }, role: UserRole.JUGADOR },
    });
    return { deleted: count, skipped: ids.length - count };
  }
}

function toAdminUserDto(
  u: UserRecord,
  activity: PlayerActivityDto | null,
): AdminUserDto {
  const authProviders = [
    u.passwordHash && 'password',
    u.googleSub && 'google',
    u.appleSub && 'apple',
  ].filter((p): p is string => Boolean(p));
  return {
    id: u.id,
    displayName: u.displayName,
    email: u.email,
    phone: u.phone,
    role: u.role,
    verified: u.verified,
    createdAt: u.createdAt,
    businessName: u.business?.name ?? null,
    authProviders,
    bannedAt: u.bannedAt,
    bannedReason: u.bannedReason,
    activity,
  };
}
