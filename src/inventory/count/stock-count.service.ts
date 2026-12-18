import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BusinessesService } from '../../businesses/businesses.service.js';
import { Page, pageArgs } from '../../common/dto/page.dto.js';
import { round3, toQty } from '../../common/utils/quantity.js';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  StockAdjustmentReason,
  StockCountStatus,
  StockMovementType,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  ApproveStockCountDto,
  SaveStockCountDto,
  StartStockCountDto,
  StockCountDetailDto,
  StockCountDto,
  StockCountItemDto,
  StockCountsQueryDto,
  StockCountSummaryDto,
} from './stock-count.dto.js';

const itemSelect = {
  productId: true,
  expectedStock: true,
  countedStock: true,
  unitCost: true,
  appliedDelta: true,
} satisfies Prisma.StockCountItemSelect;

type ItemRecord = Prisma.StockCountItemGetPayload<{
  select: typeof itemSelect;
}>;

type CountRecord = Prisma.StockCountGetPayload<{
  include: { items: { select: typeof itemSelect } };
}>;

/**
 * Toma física de inventario: se congela el stock teórico de los productos con
 * control, se cuenta (se puede guardar por partes) y al aprobar las diferencias
 * se aplican como ajustes. Mientras el conteo está abierto el negocio sigue
 * vendiendo: por eso se aplica la diferencia (contado − teórico) sobre el
 * stock actual y no se pisa con el valor contado.
 */
@Injectable()
export class StockCountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly businesses: BusinessesService,
  ) {}

  /** Abre un conteo con todos los productos activos que llevan control de stock. */
  async start(
    ownerId: string,
    dto: StartStockCountDto,
  ): Promise<StockCountDetailDto> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const actorName = await this.userName(ownerId);
    const id = await this.prisma.$transaction(
      async (tx) => {
        // Bloquea la fila del negocio: dos "iniciar" a la vez no abren dos conteos.
        await tx.$queryRaw`SELECT id FROM "Business" WHERE id = ${businessId} FOR UPDATE`;
        const open = await tx.stockCount.findFirst({
          where: { businessId, status: StockCountStatus.ABIERTO },
          select: { id: true },
        });
        if (open) {
          throw new ConflictException(
            'Ya hay un conteo abierto: termínalo o cancélalo antes de iniciar otro',
          );
        }
        const products = await tx.product.findMany({
          where: { businessId, trackStock: true, isActive: true },
          select: { id: true, stock: true, avgCost: true },
        });
        if (products.length === 0) {
          throw new ConflictException(
            'No hay productos con control de stock para contar',
          );
        }
        const count = await tx.stockCount.create({
          data: {
            businessId,
            name: dto.name || null,
            note: dto.note || null,
            createdById: ownerId,
            createdByName: actorName,
            items: {
              create: products.map((p) => ({
                productId: p.id,
                expectedStock: p.stock,
                unitCost: p.avgCost,
              })),
            },
          },
          select: { id: true },
        });
        return count.id;
      },
      { timeout: 30_000 },
    );
    return this.detail(ownerId, id);
  }

  async list(
    ownerId: string,
    query: StockCountsQueryDto,
  ): Promise<Page<StockCountDto>> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const where: Prisma.StockCountWhereInput = {
      businessId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.search
        ? { name: { contains: query.search, mode: 'insensitive' } }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.stockCount.count({ where }),
      this.prisma.stockCount.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...pageArgs(query),
        include: { items: { select: itemSelect } },
      }),
    ]);
    return {
      items: rows.map(toCountDto),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async detail(ownerId: string, id: string): Promise<StockCountDetailDto> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const count = await this.prisma.stockCount.findFirst({
      where: { id, businessId },
      include: { items: { select: itemSelect } },
    });
    if (!count) throw new NotFoundException('El conteo no existe');
    const products = await this.prisma.product.findMany({
      where: { id: { in: count.items.map((i) => i.productId) } },
      select: {
        id: true,
        name: true,
        code: true,
        unit: {
          select: { id: true, code: true, name: true, abbreviation: true },
        },
      },
    });
    const byId = new Map(products.map((p) => [p.id, p]));
    const items = count.items
      .map((item): StockCountItemDto => {
        const product = byId.get(item.productId);
        const line = toItemMath(item);
        return {
          productId: item.productId,
          productName: product?.name ?? '',
          code: product?.code ?? null,
          unit: product!.unit,
          ...line,
          appliedDelta: toQty(item.appliedDelta),
        };
      })
      .sort((a, b) => a.productName.localeCompare(b.productName, 'es'));
    return { ...toCountDto(count), items };
  }

  /** Guarda lo contado (puede ser por partes). null deja un producto sin contar. */
  async save(
    ownerId: string,
    id: string,
    dto: SaveStockCountDto,
  ): Promise<StockCountDetailDto> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    await this.requireOpen(businessId, id);
    const ids = [...new Set(dto.items.map((i) => i.productId))];
    const inCount = await this.prisma.stockCountItem.count({
      where: { countId: id, productId: { in: ids } },
    });
    if (inCount !== ids.length) {
      throw new BadRequestException('Hay productos que no están en el conteo');
    }
    await this.prisma.$transaction(
      dto.items.map((line) =>
        this.prisma.stockCountItem.updateMany({
          where: { countId: id, productId: line.productId },
          data: { countedStock: line.countedStock ?? null },
        }),
      ),
    );
    return this.detail(ownerId, id);
  }

  /** Aprueba el conteo: aplica cada diferencia al stock como un ajuste. */
  async approve(
    ownerId: string,
    id: string,
    dto: ApproveStockCountDto,
  ): Promise<StockCountDetailDto> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const actorName = await this.userName(ownerId);
    const reason = dto.reasonType ?? StockAdjustmentReason.CONTEO;
    await this.prisma.$transaction(
      async (tx) => {
        // Reclama el conteo: si otro lo aprobó o canceló a la vez, este no hace nada.
        const claimed = await tx.stockCount.updateMany({
          where: { id, businessId, status: StockCountStatus.ABIERTO },
          data: {
            status: StockCountStatus.APROBADO,
            closedAt: new Date(),
            closedById: ownerId,
            closedByName: actorName,
          },
        });
        if (claimed.count === 0) await this.throwNotOpen(businessId, id);
        const count = await tx.stockCount.findUniqueOrThrow({
          where: { id },
          select: { name: true },
        });
        const items = await tx.stockCountItem.findMany({
          where: { countId: id, countedStock: { not: null } },
          select: itemSelect,
        });
        if (items.length === 0) {
          throw new BadRequestException(
            'Todavía no has contado ningún producto',
          );
        }
        const note = count.name
          ? `Conteo físico: ${count.name}`
          : 'Conteo físico';
        for (const item of items) {
          const difference = round3(
            Number(item.countedStock) - Number(item.expectedStock),
          );
          if (difference === 0) continue;
          const updated = await tx.product.update({
            where: { id: item.productId },
            data: { stock: { increment: difference } },
            select: { stock: true },
          });
          let applied = difference;
          let stockAfter = toQty(updated.stock);
          if (stockAfter < 0) {
            // Se vendió durante el conteo más de lo que quedaba: el stock no baja de 0.
            applied = round3(difference - stockAfter);
            stockAfter = 0;
            await tx.product.update({
              where: { id: item.productId },
              data: { stock: 0 },
            });
          }
          if (applied === 0) continue;
          await tx.stockCountItem.updateMany({
            where: { countId: id, productId: item.productId },
            data: { appliedDelta: applied },
          });
          await tx.stockMovement.create({
            data: {
              businessId,
              productId: item.productId,
              type: StockMovementType.AJUSTE,
              reason,
              quantity: applied,
              stockAfter,
              countId: id,
              note,
              createdById: ownerId,
              createdByName: actorName,
            },
          });
        }
      },
      { timeout: 60_000 },
    );
    return this.detail(ownerId, id);
  }

  /** Cancela el conteo sin tocar el stock. */
  async cancel(ownerId: string, id: string): Promise<StockCountDetailDto> {
    const businessId = await this.businesses.requireSalesModule(ownerId);
    const actorName = await this.userName(ownerId);
    const { count } = await this.prisma.stockCount.updateMany({
      where: { id, businessId, status: StockCountStatus.ABIERTO },
      data: {
        status: StockCountStatus.CANCELADO,
        closedAt: new Date(),
        closedById: ownerId,
        closedByName: actorName,
      },
    });
    if (count === 0) await this.throwNotOpen(businessId, id);
    return this.detail(ownerId, id);
  }

  private async requireOpen(businessId: string, id: string): Promise<void> {
    const count = await this.prisma.stockCount.findFirst({
      where: { id, businessId },
      select: { status: true },
    });
    if (!count) throw new NotFoundException('El conteo no existe');
    if (count.status !== StockCountStatus.ABIERTO) {
      throw new ConflictException('El conteo ya está cerrado');
    }
  }

  private async throwNotOpen(businessId: string, id: string): Promise<never> {
    await this.requireOpen(businessId, id);
    throw new ConflictException('El conteo ya está cerrado');
  }

  private async userName(userId: string): Promise<string | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { displayName: true },
    });
    return user?.displayName ?? null;
  }
}

function toItemMath(item: ItemRecord) {
  const expected = toQty(item.expectedStock);
  const counted = toQty(item.countedStock);
  const unitCost = item.unitCost === null ? null : Number(item.unitCost);
  const difference = counted === null ? null : round3(counted - expected);
  return {
    expectedStock: expected,
    countedStock: counted,
    difference,
    unitCost,
    differenceValue:
      difference === null
        ? null
        : Math.round(difference * (unitCost ?? 0) * 100) / 100,
  };
}

function summarize(items: ItemRecord[]): StockCountSummaryDto {
  let counted = 0;
  let withDifference = 0;
  let shortage = 0;
  let surplus = 0;
  for (const item of items) {
    const line = toItemMath(item);
    if (line.difference === null) continue;
    counted += 1;
    if (line.difference === 0) continue;
    withDifference += 1;
    if (line.differenceValue! < 0) shortage -= line.differenceValue!;
    else surplus += line.differenceValue!;
  }
  return {
    products: items.length,
    counted,
    pending: items.length - counted,
    withDifference,
    shortageValue: Math.round(shortage * 100) / 100,
    surplusValue: Math.round(surplus * 100) / 100,
  };
}

function toCountDto(count: CountRecord): StockCountDto {
  return {
    id: count.id,
    status: count.status,
    name: count.name,
    note: count.note,
    createdByName: count.createdByName,
    createdAt: count.createdAt,
    closedAt: count.closedAt,
    closedByName: count.closedByName,
    summary: summarize(count.items),
  };
}
