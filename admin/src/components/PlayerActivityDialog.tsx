import { formatCop, formatDate, formatDateTime, RESERVATION_SOURCE, RESERVATION_STATUS, SPORT_LABELS } from '../lib/format';
import type { PlayerDetail } from '../lib/types';
import { useApi } from '../lib/useApi';
import { Badge, Button, ErrorBanner, Modal, Skeleton, Table, Td, Th } from './ui';

const COUPON_STATUS = {
  IN_PROGRESS: { label: 'En curso', tone: 'neutral' },
  EARNED: { label: 'Ganado, sin usar', tone: 'success' },
  REDEEMED: { label: 'Redimido', tone: 'warn' },
} as const;

function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="rounded-lg border border-border bg-surface-2 p-3">
      <p className="text-xs text-fg-3">{label}</p>
      <p className="mt-0.5 text-lg font-semibold tabular-nums">{value}</p>
      {hint && <p className="text-xs text-fg-3">{hint}</p>}
    </div>
  );
}

/** Actividad de un jugador: reservas, consumos, bonos, sedes y favoritos. */
export function PlayerActivityDialog({
  playerId,
  onClose,
}: {
  /** null = cerrado. */
  playerId: string | null;
  onClose: () => void;
}) {
  const detail = useApi<PlayerDetail>(playerId ? `/admin/users/${playerId}/activity` : null);
  const d = detail.data?.user.id === playerId ? detail.data : undefined;
  const a = d?.activity;

  return (
    <Modal
      open={playerId !== null}
      size="2xl"
      title={d ? d.user.displayName : 'Actividad del jugador'}
      description={d ? [d.user.email, d.user.phone].filter(Boolean).join(' · ') : undefined}
      onClose={onClose}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Cerrar
        </Button>
      }
    >
      {detail.error && <ErrorBanner message={detail.error} onRetry={detail.reload} />}
      {!d && !detail.error && (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-16" />
          <Skeleton className="h-40" />
        </div>
      )}
      {d && a && (
        <div className="flex flex-col gap-6">
          <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat
              label="Reservas"
              value={a.reservations.total}
              hint={`${a.reservations.played} jugadas · ${a.reservations.upcoming} próximas`}
            />
            <Stat
              label="Canceladas / no asistió"
              value={`${a.reservations.cancelled} / ${a.reservations.noShow}`}
            />
            <Stat
              label="Consumos"
              value={a.consumptions.sales}
              hint={a.consumptions.sales ? formatCop(a.consumptions.total) : 'Sin consumos'}
            />
            <Stat label="Total pagado" value={formatCop(a.totalPaid)} />
            <Stat
              label="Bonos"
              value={a.coupons.earned}
              hint={`disponibles · ${a.coupons.inProgress} en curso · ${a.coupons.redeemed} redimidos`}
            />
            <Stat label="Último ingreso" value={a.lastLoginAt ? formatDate(a.lastLoginAt) : 'Nunca'} />
            <Stat
              label="Última reserva"
              value={a.lastReservationAt ? formatDate(a.lastReservationAt) : '—'}
            />
            <Stat label="Alta" value={formatDate(d.user.createdAt)} />
            <Stat
              label="Origen"
              value={d.user.origin === 'BUSINESS' ? 'Lo registró un negocio' : d.user.origin === 'SELF' ? 'Se registró solo' : '—'}
              hint={d.user.createdByBusinessName ?? undefined}
            />
          </section>

          <section>
            <h3 className="mb-2 text-sm font-semibold">Favoritos</h3>
            <div className="grid gap-3 sm:grid-cols-3">
              <Stat
                label="Sede"
                value={a.favoriteBusiness?.name ?? '—'}
                hint={a.favoriteBusiness ? `${a.favoriteBusiness.reservations} reservas` : undefined}
              />
              <Stat
                label="Cancha"
                value={a.favoriteCourt?.name ?? '—'}
                hint={a.favoriteCourt?.businessName}
              />
              <Stat
                label="Deporte"
                value={a.favoriteSport ? (SPORT_LABELS[a.favoriteSport.sport] ?? a.favoriteSport.sport) : '—'}
                hint={a.favoriteSport ? `${a.favoriteSport.reservations} reservas` : undefined}
              />
            </div>
          </section>

          {d.businesses.length > 0 && (
            <section>
              <h3 className="mb-2 text-sm font-semibold">Sedes donde ha reservado</h3>
              <Table>
                <thead>
                  <tr>
                    <Th>Sede</Th>
                    <Th align="right">Reservas</Th>
                    <Th align="right">Jugadas</Th>
                    <Th align="right">Pagado</Th>
                  </tr>
                </thead>
                <tbody>
                  {d.businesses.map((b) => (
                    <tr key={b.id}>
                      <Td>{b.name}</Td>
                      <Td align="right">{b.reservations}</Td>
                      <Td align="right">{b.played}</Td>
                      <Td align="right">{formatCop(b.paid)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </section>
          )}

          <section>
            <h3 className="mb-2 text-sm font-semibold">Bonos</h3>
            {d.coupons.length === 0 ? (
              <p className="text-sm text-fg-3">No tiene tarjetas de bono.</p>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Bono</Th>
                    <Th>Sede</Th>
                    <Th>Progreso</Th>
                    <Th>Estado</Th>
                  </tr>
                </thead>
                <tbody>
                  {d.coupons.map((c) => (
                    <tr key={c.id}>
                      <Td>
                        <p className="font-medium">{c.couponName}</p>
                        <p className="text-xs text-fg-3">{c.rewardDescription}</p>
                      </Td>
                      <Td className="text-fg-2">{c.businessName}</Td>
                      <Td className="tabular-nums">
                        {Math.min(c.stamps, c.required)} / {c.required}
                      </Td>
                      <Td>
                        <Badge tone={COUPON_STATUS[c.status].tone}>{COUPON_STATUS[c.status].label}</Badge>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </section>

          <section>
            <h3 className="mb-2 text-sm font-semibold">Últimas reservas</h3>
            {d.recentReservations.length === 0 ? (
              <p className="text-sm text-fg-3">Aún no tiene reservas.</p>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Fecha</Th>
                    <Th>Sede / cancha</Th>
                    <Th>Hecha por</Th>
                    <Th>Estado</Th>
                    <Th align="right">Valor</Th>
                    <Th align="right">Consumos</Th>
                  </tr>
                </thead>
                <tbody>
                  {d.recentReservations.map((r) => (
                    <tr key={r.id}>
                      <Td className="whitespace-nowrap">{formatDateTime(r.start)}</Td>
                      <Td>
                        <p>{r.businessName}</p>
                        <p className="text-xs text-fg-3">
                          {r.courtName} · {SPORT_LABELS[r.sport] ?? r.sport}
                        </p>
                      </Td>
                      <Td>
                        <Badge tone={RESERVATION_SOURCE[r.source]?.tone ?? 'neutral'}>
                          {RESERVATION_SOURCE[r.source]?.label ?? r.source}
                        </Badge>
                      </Td>
                      <Td>
                        <Badge tone={RESERVATION_STATUS[r.status]?.tone ?? 'neutral'}>
                          {RESERVATION_STATUS[r.status]?.label ?? r.status}
                        </Badge>
                      </Td>
                      <Td align="right">{formatCop(r.totalPrice)}</Td>
                      <Td align="right">{r.consumptionsTotal ? formatCop(r.consumptionsTotal) : '—'}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </section>
        </div>
      )}
    </Modal>
  );
}
