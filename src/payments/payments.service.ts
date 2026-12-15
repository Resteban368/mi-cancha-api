import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BusinessesService } from '../businesses/businesses.service.js';
import { CashLimitService } from '../cash-limit/cash-limit.service.js';
import type { CashLimitLevel } from '../cash-limit/dto/cash-limit.dto.js';
import { CashRegistersService } from '../cash-registers/cash-registers.service.js';
import { CatalogsService } from '../catalogs/catalogs.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PaymentStatus, SaleStatus } from '../generated/prisma/enums.js';
import { StampedCoupon, syncCouponStamps } from '../coupons/coupon-stamps.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  CreatePaymentDto,
  CreateSplitPaymentDto,
  PaymentDto,
  RejectPaymentDto,
} from './dto/payment.dto.js';
import { assertValidLines } from './payment-lines.js';
import {
  assertFitsBalance,
  lockedReservationBalance,
} from './reservation-balance.js';
import { PaymentSplit, splitPayments } from './payment-split.js';

const paymentInclude = {
  method: { select: { code: true } },
  reservation: {
    select: { start: true, court: { select: { name: true } } },
  },
} satisfies Prisma.PaymentInclude;

type PaymentWithReservation = Prisma.PaymentGetPayload<{
  include: typeof paymentInclude;
}>;

@Injectable()
export class PaymentsService {
  private readonly utcOffset: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly businesses: BusinessesService,
    private readonly catalogs: CatalogsService,
    private readonly cashRegisters: CashRegistersService,
    private readonly cashLimit: CashLimitService,
    config: ConfigService,
  ) {
    this.utcOffset = config.getOrThrow<string>('APP_UTC_OFFSET');
  }

  async findAll(
    ownerId: string,
    status?: PaymentStatus,
  ): Promise<PaymentDto[]> {
    const businessId = await this.businesses.requireBusinessId(ownerId);
    const payments = await this.prisma.payment.findMany({
      where: { businessId, status },
      include: paymentInclude,
      orderBy: { receivedAt: 'desc' },
    });
    const splits = await this.splits(businessId, payments);
    return payments.map((p) => toPaymentDto(p, splits.get(p.id)));
  }

  /**
   * Cuánto de cada pago fue para la cancha y cuánto para productos (ver
   * splitPayments). Para repartir hace falta todo lo pagado en sus reservas,
   * aunque no esté en la lista.
   */
  async splits(
    businessId: string,
    payments: Pick<
      PaymentWithReservation,
      'id' | 'amount' | 'status' | 'receivedAt' | 'reservationId' | 'saleId'
    >[],
  ): Promise<Map<string, PaymentSplit>> {
    const ids = [...new Set(payments.flatMap((p) => p.reservationId ?? []))];
    const groups = ids.length
      ? await this.prisma.reservation.findMany({
          where: { businessId, id: { in: ids }, groupId: { not: null } },
          select: { groupId: true },
        })
      : [];
    const groupIds = [...new Set(groups.map((g) => g.groupId!))];
    const reservations = ids.length
      ? await this.prisma.reservation.findMany({
          where: {
            businessId,
            OR: [{ id: { in: ids } }, { groupId: { in: groupIds } }],
          },
          select: {
            id: true,
            groupId: true,
            totalPrice: true,
            sales: {
              where: { status: SaleStatus.ACTIVE, payments: { none: {} } },
              select: { total: true },
            },
            payments: {
              select: {
                id: true,
                amount: true,
                status: true,
                receivedAt: true,
                reservationId: true,
                saleId: true,
              },
            },
          },
        })
      : [];
    const all = new Map(
      [...payments, ...reservations.flatMap((r) => r.payments)].map((p) => [
        p.id,
        {
          id: p.id,
          amount: Number(p.amount),
          status: p.status,
          receivedAt: p.receivedAt,
          reservationId: p.reservationId,
          saleId: p.saleId,
        },
      ]),
    );
    return splitPayments(
      [...all.values()],
      reservations.map((r) => ({
        id: r.id,
        groupId: r.groupId,
        totalPrice: Number(r.totalPrice),
        chargedConsumptions: r.sales.reduce(
          (sum, s) => sum + Number(s.total),
          0,
        ),
      })),
    );
  }

  private async toDto(
    businessId: string,
    payment: PaymentWithReservation,
    stamp: StampedCoupon | null = null,
  ): Promise<PaymentDto> {
    const splits = await this.splits(businessId, [payment]);
    return toPaymentDto(payment, splits.get(payment.id), stamp);
  }

  /** Pago registrado por el propio negocio: queda aprobado de inmediato. */
  async create(ownerId: string, dto: CreatePaymentDto): Promise<PaymentDto> {
    const businessId = await this.businesses.requireBusinessId(ownerId);
    if (dto.reservationId) {
      const reservation = await this.prisma.reservation.findFirst({
        where: { id: dto.reservationId, businessId },
        select: { id: true },
      });
      if (!reservation) throw new NotFoundException('La reserva no existe');
    }

    const method = await this.catalogs.resolvePaymentMethod(dto.method);
    // La referencia es opcional: se guarda si el método la pide y la envían.
    const reference = dto.reference?.trim() || null;
    const registerId = await this.cashRegisters.resolveActiveRegisterId(
      businessId,
      dto.registerId,
    );
    // Con la caja en el tope no se aceptan más cobros en efectivo.
    const limitBefore = await this.cashLimit.assertCanCollect(
      businessId,
      registerId,
      method.code,
    );

    let stamp: StampedCoupon | null = null;
    const payment = await this.prisma.$transaction(async (tx) => {
      if (dto.reservationId) {
        await this.assertReservationAccepts(
          tx,
          businessId,
          dto.reservationId,
          dto.amount,
        );
      }
      const created = await tx.payment.create({
        data: {
          businessId,
          reservationId: dto.reservationId,
          customerName: dto.customerName,
          amount: dto.amount,
          methodId: method.id,
          concept: dto.concept,
          reference: method.requiresReference ? reference : null,
          note: dto.note,
          status: PaymentStatus.APPROVED,
          registeredByBusiness: true,
          registerId,
        },
        include: paymentInclude,
      });
      if (dto.reservationId) {
        stamp = await syncCouponStamps(
          tx,
          businessId,
          dto.reservationId,
          this.utcOffset,
        );
      }
      return created;
    });
    await this.cashLimit.afterCollect(businessId, registerId, limitBefore);
    return this.toDto(businessId, payment, stamp);
  }

  /**
   * Pago dividido entre varios métodos (por ejemplo, efectivo y transferencia):
   * crea un pago aprobado por cada parte, todo o nada.
   */
  async createSplit(
    ownerId: string,
    dto: CreateSplitPaymentDto,
  ): Promise<PaymentDto[]> {
    assertValidLines(dto.lines);
    const businessId = await this.businesses.requireBusinessId(ownerId);
    if (dto.reservationId) {
      const reservation = await this.prisma.reservation.findFirst({
        where: { id: dto.reservationId, businessId },
        select: { id: true },
      });
      if (!reservation) throw new NotFoundException('La reserva no existe');
    }

    const methods = await Promise.all(
      dto.lines.map((l) => this.catalogs.resolvePaymentMethod(l.method)),
    );
    const registerId = await this.cashRegisters.resolveActiveRegisterId(
      businessId,
      dto.registerId,
    );
    // Con la caja en el tope no se aceptan más cobros en efectivo.
    let limitBefore: CashLimitLevel | null = null;
    for (const method of methods) {
      limitBefore =
        (await this.cashLimit.assertCanCollect(
          businessId,
          registerId,
          method.code,
        )) ?? limitBefore;
    }

    let stamp: StampedCoupon | null = null;
    const payments = await this.prisma.$transaction(async (tx) => {
      const created: PaymentWithReservation[] = [];
      if (dto.reservationId) {
        await this.assertReservationAccepts(
          tx,
          businessId,
          dto.reservationId,
          dto.lines.reduce((sum, l) => sum + l.amount, 0),
        );
      }
      for (const [i, line] of dto.lines.entries()) {
        const method = methods[i];
        const reference = line.reference?.trim() || null;
        created.push(
          await tx.payment.create({
            data: {
              businessId,
              reservationId: dto.reservationId,
              customerName: dto.customerName,
              amount: line.amount,
              methodId: method.id,
              concept: dto.concept,
              reference: method.requiresReference ? reference : null,
              note: dto.note,
              status: PaymentStatus.APPROVED,
              registeredByBusiness: true,
              registerId,
            },
            include: paymentInclude,
          }),
        );
      }
      if (dto.reservationId) {
        stamp = await syncCouponStamps(
          tx,
          businessId,
          dto.reservationId,
          this.utcOffset,
        );
      }
      return created;
    });
    await this.cashLimit.afterCollect(businessId, registerId, limitBefore);
    const splits = await this.splits(businessId, payments);
    // El sello es uno por la reserva: se adjunta solo a la última línea.
    return payments.map((p, i) =>
      toPaymentDto(
        p,
        splits.get(p.id),
        i === payments.length - 1 ? stamp : null,
      ),
    );
  }

  /**
   * La reserva solo recibe pagos mientras tenga saldo y sin pasarse de él:
   * pagada del todo no admite otro pago, y se puede pagar menos (queda un
   * restante) o todo lo que falta.
   */
  private async assertReservationAccepts(
    tx: Prisma.TransactionClient,
    businessId: string,
    reservationId: string,
    amount: number,
  ): Promise<void> {
    const balance = await lockedReservationBalance(
      tx,
      businessId,
      reservationId,
    );
    if (balance === null) throw new NotFoundException('La reserva no existe');
    assertFitsBalance(balance, amount);
  }

  approve(ownerId: string, paymentId: string): Promise<PaymentDto> {
    return this.resolvePending(ownerId, paymentId, {
      status: PaymentStatus.APPROVED,
    });
  }

  reject(
    ownerId: string,
    paymentId: string,
    dto: RejectPaymentDto,
  ): Promise<PaymentDto> {
    return this.resolvePending(ownerId, paymentId, {
      status: PaymentStatus.REJECTED,
      rejectionReason: dto.reason,
    });
  }

  private async resolvePending(
    ownerId: string,
    paymentId: string,
    data: Prisma.PaymentUpdateManyMutationInput,
  ): Promise<PaymentDto> {
    const businessId = await this.businesses.requireBusinessId(ownerId);
    if (data.status === PaymentStatus.APPROVED) {
      // Un pago en línea pendiente no se aprueba si la reserva ya se pagó por otro lado.
      const pending = await this.prisma.payment.findFirst({
        where: { id: paymentId, businessId, status: PaymentStatus.PENDING },
        select: { reservationId: true, amount: true },
      });
      if (pending?.reservationId) {
        const { reservationId } = pending;
        await this.prisma.$transaction((tx) =>
          this.assertReservationAccepts(
            tx,
            businessId,
            reservationId,
            Number(pending.amount),
          ),
        );
      }
    }
    // updateMany con el estado en el filtro evita aprobar dos veces en paralelo.
    const { count } = await this.prisma.payment.updateMany({
      where: { id: paymentId, businessId, status: PaymentStatus.PENDING },
      data,
    });
    const payment = await this.prisma.payment.findFirst({
      where: { id: paymentId, businessId },
      include: paymentInclude,
    });
    if (!payment) throw new NotFoundException('El pago no existe');
    if (count === 0) {
      throw new ConflictException('El pago ya fue validado');
    }
    let stamp: StampedCoupon | null = null;
    if (payment.status === PaymentStatus.APPROVED && payment.reservationId) {
      const { reservationId } = payment;
      stamp = await this.prisma.$transaction((tx) =>
        syncCouponStamps(tx, businessId, reservationId, this.utcOffset),
      );
    }
    return this.toDto(businessId, payment, stamp);
  }
}

function toPaymentDto(
  p: PaymentWithReservation,
  split: PaymentSplit = { court: Number(p.amount), products: 0 },
  stamp: StampedCoupon | null = null,
): PaymentDto {
  return {
    id: p.id,
    number: p.number,
    customerName: p.customerName,
    amount: Number(p.amount),
    method: p.method.code,
    concept: p.concept,
    receivedAt: p.receivedAt,
    status: p.status,
    reservationId: p.reservationId,
    courtName: p.reservation?.court.name ?? null,
    reservationStart: p.reservation?.start ?? null,
    reference: p.reference,
    note: p.note,
    rejectionReason: p.rejectionReason,
    registeredByBusiness: p.registeredByBusiness,
    courtAmount: split.court,
    productsAmount: split.products,
    loyaltyStampCoupon: stamp?.couponName ?? null,
  };
}
