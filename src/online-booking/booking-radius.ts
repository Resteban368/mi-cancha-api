import { BadRequestException } from '@nestjs/common';

interface Point {
  latitude: number | null;
  longitude: number | null;
}

export interface RadiusBusiness extends Point {
  cityId: string | null;
  city: Point | null;
  webBookingRadiusKm: number | null;
}

export interface RadiusPlayer {
  cityId: string | null;
  city: Point | null;
}

export const CITY_REQUIRED_MESSAGE =
  'Agrega tu ciudad en Mi perfil para poder reservar en línea';

/** Kilómetros en línea recta entre dos puntos (haversine). */
export function distanceKm(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const h =
    Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 +
    Math.cos(rad(a.latitude)) *
      Math.cos(rad(b.latitude)) *
      Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

function point(p: Point | null) {
  return p && p.latitude !== null && p.longitude !== null
    ? { latitude: p.latitude, longitude: p.longitude }
    : null;
}

/**
 * Impide reservar en línea a quien vive lejos de la sede. No bloquea si el
 * negocio quitó el límite o si faltan datos para medir la distancia.
 */
export function assertWithinRadius(
  business: RadiusBusiness,
  player: RadiusPlayer,
): void {
  const radius = business.webBookingRadiusKm;
  if (radius === null) return;
  // La sede: su punto en el mapa o, si no lo fijó, el centro de su ciudad.
  const venue = point(business) ?? point(business.city);
  if (!venue) return;
  if (!player.cityId) {
    throw new BadRequestException(CITY_REQUIRED_MESSAGE);
  }
  // Misma ciudad: siempre puede, aunque el municipio sea muy extenso.
  if (player.cityId === business.cityId) return;
  const home = point(player.city);
  if (!home || distanceKm(home, venue) <= radius) return;
  throw new BadRequestException(
    `Esta sede solo recibe reservas en línea de jugadores que estén a menos de ${radius} km. Comunícate con ella para reservar.`,
  );
}
