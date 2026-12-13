import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BusinessesService } from '../businesses/businesses.service.js';
import { CatalogsService } from '../catalogs/catalogs.service.js';
import { CASH_METHOD, expectedCash } from '../cash/cash.service.js';
import { CashMethodDto } from '../cash/dto/cash.dto.js';
import { Page, pageArgs } from '../common/dto/page.dto.js';
import { Prisma } from '../generated/prisma/client.js';
import {
  CashMovementType,
  CashShiftCloseType,
  PaymentStatus,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { EmployeesService } from '../employees/employees.service.js';
import {
  CashRegisterCurrentDto,
  CashRegisterDto,
  CashRegisterSessionDto,
  CashShiftDto,
  CashShiftExpenseDto,
  CashShiftMovementDto,
  CloseShiftDto,
  CreateCashRegisterDto,
  CreateShiftExpenseDto,
  CreateShiftMovementDto,
  OpenShiftDto,
  UpdateCashRegisterDto,
  VoidShiftEntryDto,
} from './dto/cash-register.dto.js';

const expenseInclude = {
  method: { select: { code: true, name: true } },
} satisfies Prisma.CashShiftExpenseInclude;

type ExpenseRecord = Prisma.CashShiftExpenseGetPayload<{
  include: typeof expenseInclude;
}>;

const shiftInclude = {
  employee: { select: { name: true } },
  session: {
    select: { registerId: true, register: { select: { name: true } } },
  },
  expenses: { include: expenseInclude, orderBy: { createdAt: 'desc' } },
  movements: { orderBy: { createdAt: 'desc' } },
} satisfies Prisma.CashShiftInclude;

type ShiftRecord = Prisma.CashShiftGetPayload<{ include: typeof shiftInclude }>;
type MovementRecord = ShiftRecord['movements'][number];

const sessionInclude = {
  register: { select: { name: true } },
  shifts: {
    include: shiftInclude,
    orderBy: { openedAt: 'asc' },
  },
} satisfies Prisma.CashRegisterSessionInclude;

type SessionRecord = Prisma.CashRegisterSessionGetPayload<{
  include: typeof sessionInclude;
}>;

/**
 * Cajas con cajero (CashMode.MULTIPLE): cada CashRegister puede tener varios
 * CashShift seguidos (uno por cajero, con cierres PARCIAL de relevo) hasta
 * que uno la cierra del todo (FINAL). No reemplaza la caja clásica
 * (CashSession, CashService): un negocio sin cajeros sigue igual que hoy.
 */
@Injectable()
export class CashRegistersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly businesses: BusinessesService,
    private readonly catalogs: CatalogsService,
    private readonly employees: EmployeesService,
  ) {}

  // ---------- Cajas (registros) ----------

  async listRegisters(ownerId: string): Promise<CashRegisterDto[]> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const registers = await this.prisma.cashRegister.findMany({
      where: { businessId },
      include: {
        sessions: { where: { closedAt: null }, select: { id: true } },
      },
      orderBy: { name: 'asc' },
    });
    return registers.map((r) => ({
      id: r.id,
      name: r.name,
      isActive: r.isActive,
      open: r.sessions.length > 0,
    }));
  }

  async createRegister(
    ownerId: string,
    dto: CreateCashRegisterDto,
  ): Promise<CashRegisterDto> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const taken = await this.prisma.cashRegister.findFirst({
      where: { businessId, name: { equals: dto.name, mode: 'insensitive' } },
      select: { id: true },
    });
    if (taken) {
      throw new ConflictException(`Ya tienes una caja llamada "${dto.name}"`);
    }
    const register = await this.prisma.cashRegister.create({
      data: { businessId, name: dto.name },
    });
    return {
      id: register.id,
      name: register.name,
      isActive: register.isActive,
      open: false,
    };
  }

  async updateRegister(
    ownerId: string,
    id: string,
    dto: UpdateCashRegisterDto,
  ): Promise<CashRegisterDto> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const current = await this.prisma.cashRegister.findFirst({
      where: { id, businessId },
      select: { id: true },
    });
    if (!current) throw new NotFoundException('La caja no existe');
    if (dto.name !== undefined) {
      const taken = await this.prisma.cashRegister.findFirst({
        where: {
          businessId,
          id: { not: id },
          name: { equals: dto.name, mode: 'insensitive' },
        },
        select: { id: true },
      });
      if (taken) {
        throw new ConflictException(`Ya tienes una caja llamada "${dto.name}"`);
      }
    }
    const register = await this.prisma.cashRegister.update({
      where: { id },
      data: { name: dto.name, isActive: dto.isActive },
      include: {
        sessions: { where: { closedAt: null }, select: { id: true } },
      },
    });
    return {
      id: register.id,
      name: register.name,
      isActive: register.isActive,
      open: register.sessions.length > 0,
    };
  }

  /**
   * A qué caja va un pago sin que lo diga quien lo registra: si el negocio
   * tiene como mucho una abierta, se detecta sola; si hay varias, hay que
   * decirlo (explicitRegisterId) o se rechaza para no mezclar cajeros.
   * Devuelve null para negocios que no usan cajeros (caja clásica).
   */
  async resolveActiveRegisterId(
    businessId: string,
    explicitRegisterId?: string,
  ): Promise<string | null> {
    if (explicitRegisterId) {
      const register = await this.prisma.cashRegister.findFirst({
        where: { id: explicitRegisterId, businessId },
        select: { id: true },
      });
      if (!register) throw new NotFoundException('La caja no existe');
      return register.id;
    }
    const open = await this.prisma.cashRegisterSession.findMany({
      where: { businessId, closedAt: null },
      select: { registerId: true },
    });
    if (open.length === 0) return null;
    if (open.length > 1) {
      throw new ConflictException(
        'Hay varias cajas abiertas: indica a cuál va este pago (registerId)',
      );
    }
    return open[0].registerId;
  }

  // ---------- Turnos ----------

  async current(
    ownerId: string,
    registerId: string,
  ): Promise<CashRegisterCurrentDto> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const register = await this.requireRegister(businessId, registerId);
    const session = await this.prisma.cashRegisterSession.findFirst({
      where: { registerId, closedAt: null },
    });
    const activeShift = session
      ? await this.prisma.cashShift.findFirst({
          where: { sessionId: session.id, closedAt: null },
          include: shiftInclude,
        })
      : null;
    return {
      register: {
        id: register.id,
        name: register.name,
        isActive: register.isActive,
        open: !!session,
      },
      activeShift: activeShift
        ? await this.toShiftDto(activeShift, new Date())
        : null,
      waitingForPickup: !!session && !activeShift,
    };
  }

  async openShift(ownerId: string, dto: OpenShiftDto): Promise<CashShiftDto> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const register = await this.requireRegister(businessId, dto.registerId);
    const employee = await this.employees.verifyCredentials(
      businessId,
      dto.documentId,
      dto.pin,
    );
    const session = await this.prisma.cashRegisterSession.findFirst({
      where: { registerId: register.id, closedAt: null },
      include: { shifts: { where: { closedAt: null }, select: { id: true } } },
    });
    if (session?.shifts.length) {
      throw new ConflictException(
        'Ya hay un turno activo en esa caja: ciérralo (o que lo cierre quien lo tiene) antes de abrir otro',
      );
    }
    let openingCash: number;
    let sessionId: string;
    if (session) {
      // Retoma una caja que alguien entregó: arranca con lo que contó al entregar.
      const lastShift = await this.prisma.cashShift.findFirst({
        where: { sessionId: session.id, closedAt: { not: null } },
        orderBy: { closedAt: 'desc' },
        select: { countedCash: true },
      });
      openingCash = lastShift ? Number(lastShift.countedCash) : 0;
      sessionId = session.id;
    } else {
      if (dto.openingCash === undefined) {
        throw new BadRequestException(
          'La caja está cerrada: indica con cuánto efectivo la abres (openingCash)',
        );
      }
      const created = await this.prisma.cashRegisterSession.create({
        data: { businessId, registerId: register.id },
      });
      openingCash = dto.openingCash;
      sessionId = created.id;
    }
    const shift = await this.prisma.cashShift.create({
      data: {
        sessionId,
        employeeId: employee.id,
        openingCash,
        note: dto.note || null,
      },
      include: shiftInclude,
    });
    return this.toShiftDto(shift, new Date());
  }

  async closeShift(ownerId: string, dto: CloseShiftDto): Promise<CashShiftDto> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const register = await this.requireRegister(businessId, dto.registerId);
    const employee = await this.employees.verifyCredentials(
      businessId,
      dto.documentId,
      dto.pin,
    );
    const session = await this.prisma.cashRegisterSession.findFirst({
      where: { registerId: register.id, closedAt: null },
    });
    const shift = session
      ? await this.prisma.cashShift.findFirst({
          where: { sessionId: session.id, closedAt: null },
          include: shiftInclude,
        })
      : null;
    if (!shift)
      throw new ConflictException('No hay un turno activo en esa caja');
    if (shift.employeeId !== employee.id) {
      throw new ForbiddenException(
        'Esta caja la tiene otro cajero: solo quien la abrió o la retomó la puede cerrar',
      );
    }
    const closedAt = new Date();
    const methods = await this.methods(register.id, shift.openedAt, closedAt);
    const moves = movementTotals(shift.movements);
    const expected = expectedCash(
      Number(shift.openingCash),
      methods,
      expenseTotals(shift.expenses).cash,
      moves.in,
      moves.out,
    );
    const { count } = await this.prisma.cashShift.updateMany({
      where: { id: shift.id, closedAt: null },
      data: {
        closedAt,
        closeType: dto.closeType,
        expectedCash: expected,
        countedCash: dto.countedCash,
        difference: round2(dto.countedCash - expected),
        note: dto.note || shift.note,
        summary: methods as unknown as Prisma.InputJsonValue,
      },
    });
    if (count === 0) throw new ConflictException('El turno ya fue cerrado');
    if (dto.closeType === CashShiftCloseType.FINAL) {
      await this.prisma.cashRegisterSession.update({
        where: { id: shift.sessionId },
        data: { closedAt },
      });
    }
    const closed = await this.prisma.cashShift.findUniqueOrThrow({
      where: { id: shift.id },
      include: shiftInclude,
    });
    return this.toShiftDto(closed);
  }

  async history(
    ownerId: string,
    registerId: string | undefined,
    query: { page: number; pageSize: number },
  ): Promise<Page<CashRegisterSessionDto>> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const where = {
      businessId,
      closedAt: { not: null },
      ...(registerId ? { registerId } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.cashRegisterSession.findMany({
        where,
        include: sessionInclude,
        orderBy: { closedAt: 'desc' },
        ...pageArgs(query),
      }),
      this.prisma.cashRegisterSession.count({ where }),
    ]);
    return {
      items: await Promise.all(items.map((s) => this.toSessionDto(s))),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  // ---------- Pagos a proveedores y movimientos del turno ----------

  async addExpense(
    ownerId: string,
    dto: CreateShiftExpenseDto,
  ): Promise<CashShiftExpenseDto> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const [shift, supplier, method, employee] = await Promise.all([
      this.requireActiveShift(businessId, dto.registerId),
      this.prisma.supplier.findFirst({
        where: { id: dto.supplierId, businessId },
      }),
      this.catalogs.resolvePaymentMethod(dto.method),
      this.employees.verifyCredentials(businessId, dto.documentId, dto.pin),
    ]);
    if (shift.employeeId !== employee.id) {
      throw new ForbiddenException('Esta caja la tiene otro cajero');
    }
    if (!supplier) throw new NotFoundException('El proveedor no existe');
    if (!supplier.isActive) {
      throw new ConflictException('El proveedor está desactivado');
    }
    const expense = await this.prisma.cashShiftExpense.create({
      data: {
        businessId,
        shiftId: shift.id,
        supplierId: supplier.id,
        supplierName: supplier.name,
        amount: dto.amount,
        methodId: method.id,
        concept: dto.concept,
        createdById: ownerId,
        createdByName: employee.name,
      },
      include: expenseInclude,
    });
    return toExpenseDto(expense);
  }

  async voidExpense(
    ownerId: string,
    id: string,
    dto: VoidShiftEntryDto,
  ): Promise<CashShiftExpenseDto> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const expense = await this.prisma.cashShiftExpense.findFirst({
      where: { id, businessId },
      include: { shift: { select: { closedAt: true } } },
    });
    if (!expense) throw new NotFoundException('El pago no existe');
    if (expense.shift.closedAt) {
      throw new ConflictException(
        'El turno de ese pago ya se cerró: no se puede anular',
      );
    }
    const { count } = await this.prisma.cashShiftExpense.updateMany({
      where: { id, voidedAt: null },
      data: { voidedAt: new Date(), voidReason: dto.reason },
    });
    if (count === 0) throw new ConflictException('El pago ya fue anulado');
    return toExpenseDto(
      await this.prisma.cashShiftExpense.findUniqueOrThrow({
        where: { id },
        include: expenseInclude,
      }),
    );
  }

  async addMovement(
    ownerId: string,
    dto: CreateShiftMovementDto,
  ): Promise<CashShiftMovementDto> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const shift = await this.requireActiveShift(businessId, dto.registerId);
    const hasCredentials =
      dto.documentId !== undefined || dto.pin !== undefined;
    let actorName: string;
    if (hasCredentials) {
      if (dto.documentId === undefined || dto.pin === undefined) {
        throw new BadRequestException('Indica la cédula y el PIN del cajero');
      }
      const employee = await this.employees.verifyCredentials(
        businessId,
        dto.documentId,
        dto.pin,
      );
      if (shift.employeeId !== employee.id) {
        throw new ForbiddenException('Esta caja la tiene otro cajero');
      }
      actorName = employee.name;
    } else if (dto.type === CashMovementType.RETIRO) {
      // Recogida hecha por el administrador: sin PIN, queda a su nombre.
      const admin = await this.prisma.user.findUnique({
        where: { id: ownerId },
        select: { displayName: true },
      });
      actorName = `${admin?.displayName ?? 'Administrador'} (administrador)`;
    } else {
      throw new BadRequestException('Indica la cédula y el PIN del cajero');
    }
    const movement = await this.prisma.cashShiftMovement.create({
      data: {
        businessId,
        shiftId: shift.id,
        type: dto.type,
        amount: dto.amount,
        reason: dto.reason,
        createdById: ownerId,
        createdByName: actorName,
      },
    });
    return toMovementDto(movement);
  }

  async voidMovement(
    ownerId: string,
    id: string,
    dto: VoidShiftEntryDto,
  ): Promise<CashShiftMovementDto> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const movement = await this.prisma.cashShiftMovement.findFirst({
      where: { id, businessId },
      include: { shift: { select: { closedAt: true } } },
    });
    if (!movement) throw new NotFoundException('El movimiento no existe');
    if (movement.shift.closedAt) {
      throw new ConflictException(
        'El turno de ese movimiento ya se cerró: no se puede anular',
      );
    }
    const { count } = await this.prisma.cashShiftMovement.updateMany({
      where: { id, voidedAt: null },
      data: { voidedAt: new Date(), voidReason: dto.reason },
    });
    if (count === 0) {
      throw new ConflictException('El movimiento ya fue anulado');
    }
    return toMovementDto(
      await this.prisma.cashShiftMovement.findUniqueOrThrow({ where: { id } }),
    );
  }

  // ---------- Privados ----------

  private async requireRegister(businessId: string, id: string) {
    const register = await this.prisma.cashRegister.findFirst({
      where: { id, businessId },
    });
    if (!register) throw new NotFoundException('La caja no existe');
    return register;
  }

  private async requireActiveShift(
    businessId: string,
    registerId: string,
  ): Promise<ShiftRecord> {
    const register = await this.requireRegister(businessId, registerId);
    const session = await this.prisma.cashRegisterSession.findFirst({
      where: { registerId: register.id, closedAt: null },
    });
    const shift = session
      ? await this.prisma.cashShift.findFirst({
          where: { sessionId: session.id, closedAt: null },
          include: shiftInclude,
        })
      : null;
    if (!shift) {
      throw new ConflictException('No hay un turno activo en esa caja');
    }
    return shift;
  }

  /** Pagos aprobados de esa caja en [from, to), por método, de mayor a menor. */
  private async methods(
    registerId: string,
    from: Date,
    to: Date,
  ): Promise<CashMethodDto[]> {
    const rows = await this.prisma.$queryRaw<CashMethodDto[]>(Prisma.sql`
      SELECT pm."code", pm."name", COUNT(*)::int AS "count",
        SUM(p."amount")::float8 AS "amount"
      FROM "Payment" p
      JOIN "PaymentMethod" pm ON pm."id" = p."methodId"
      WHERE p."registerId" = ${registerId}
        AND p."status" = ${PaymentStatus.APPROVED}::"PaymentStatus"
        AND p."receivedAt" >= ${from} AND p."receivedAt" < ${to}
      GROUP BY pm."code", pm."name"
      ORDER BY "amount" DESC, pm."name"`);
    return rows.map((r) => ({ ...r, amount: round2(r.amount) }));
  }

  private async toShiftDto(
    shift: ShiftRecord,
    live?: Date,
  ): Promise<CashShiftDto> {
    const methods = live
      ? await this.methods(shift.session.registerId, shift.openedAt, live)
      : ((shift.summary as unknown as CashMethodDto[] | null) ?? []);
    const openingCash = Number(shift.openingCash);
    const totals = expenseTotals(shift.expenses);
    const moves = movementTotals(shift.movements);
    return {
      id: shift.id,
      sessionId: shift.sessionId,
      registerId: shift.session.registerId,
      registerName: shift.session.register.name,
      employeeName: shift.employee.name,
      openingCash,
      openedAt: shift.openedAt,
      closedAt: shift.closedAt,
      closeType: shift.closeType,
      note: shift.note,
      methods,
      collected: round2(methods.reduce((sum, m) => sum + m.amount, 0)),
      expectedCash:
        shift.expectedCash !== null
          ? Number(shift.expectedCash)
          : expectedCash(
              openingCash,
              methods,
              totals.cash,
              moves.in,
              moves.out,
            ),
      countedCash:
        shift.countedCash === null ? null : Number(shift.countedCash),
      difference: shift.difference === null ? null : Number(shift.difference),
      expenses: shift.expenses.map(toExpenseDto),
      expensesTotal: totals.total,
      cashExpensesTotal: totals.cash,
      movements: shift.movements.map(toMovementDto),
      cashInTotal: moves.in,
      cashOutTotal: moves.out,
    };
  }

  private async toSessionDto(
    s: SessionRecord,
  ): Promise<CashRegisterSessionDto> {
    return {
      id: s.id,
      registerId: s.registerId,
      registerName: s.register.name,
      openedAt: s.openedAt,
      closedAt: s.closedAt,
      shifts: await Promise.all(
        s.shifts.map((shift) => this.toShiftDto(shift)),
      ),
    };
  }
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function movementTotals(movements: MovementRecord[]) {
  let cashIn = 0;
  let cashOut = 0;
  for (const m of movements) {
    if (m.voidedAt) continue;
    if (m.type === CashMovementType.INGRESO) cashIn += Number(m.amount);
    else cashOut += Number(m.amount);
  }
  return { in: round2(cashIn), out: round2(cashOut) };
}

function expenseTotals(expenses: ExpenseRecord[]) {
  let total = 0;
  let cash = 0;
  for (const e of expenses) {
    if (e.voidedAt) continue;
    total += Number(e.amount);
    if (e.method.code === CASH_METHOD) cash += Number(e.amount);
  }
  return { total: round2(total), cash: round2(cash) };
}

function toExpenseDto(e: ExpenseRecord): CashShiftExpenseDto {
  return {
    id: e.id,
    supplierId: e.supplierId,
    supplierName: e.supplierName,
    amount: Number(e.amount),
    method: e.method.code,
    methodName: e.method.name,
    concept: e.concept,
    createdAt: e.createdAt,
    createdByName: e.createdByName,
    voidedAt: e.voidedAt,
    voidReason: e.voidReason,
  };
}

function toMovementDto(m: MovementRecord): CashShiftMovementDto {
  return {
    id: m.id,
    type: m.type,
    amount: Number(m.amount),
    reason: m.reason,
    createdAt: m.createdAt,
    createdByName: m.createdByName,
    voidedAt: m.voidedAt,
    voidReason: m.voidReason,
  };
}
