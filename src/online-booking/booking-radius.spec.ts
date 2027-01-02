import { BadRequestException } from '@nestjs/common';
import {
  assertWithinRadius,
  distanceKm,
  type RadiusBusiness,
} from './booking-radius.js';

const medellin = { latitude: 6.2442, longitude: -75.5812 };
const envigado = { latitude: 6.1759, longitude: -75.5917 };
const florencia = { latitude: 1.6144, longitude: -75.6062 };

const sede: RadiusBusiness = {
  ...medellin,
  cityId: 'med',
  city: medellin,
  webBookingRadiusKm: 30,
};

describe('restricción de reservas por distancia', () => {
  it('mide en línea recta', () => {
    expect(distanceKm(medellin, florencia)).toBeGreaterThan(500);
    expect(distanceKm(medellin, envigado)).toBeLessThan(10);
  });

  it('deja reservar al vecino y bloquea al que vive lejos', () => {
    expect(() =>
      assertWithinRadius(sede, { cityId: 'env', city: envigado }),
    ).not.toThrow();
    expect(() =>
      assertWithinRadius(sede, { cityId: 'flo', city: florencia }),
    ).toThrow('menos de 30 km');
  });

  it('pide la ciudad a quien no la ha elegido', () => {
    expect(() =>
      assertWithinRadius(sede, { cityId: null, city: null }),
    ).toThrow(BadRequestException);
  });

  it('usa el centro de la ciudad si la sede no fijó su punto', () => {
    expect(() =>
      assertWithinRadius(
        { ...sede, latitude: null, longitude: null },
        { cityId: 'flo', city: florencia },
      ),
    ).toThrow(BadRequestException);
  });

  it('no bloquea sin límite, sin datos o en la misma ciudad', () => {
    const lejos = { cityId: 'flo', city: florencia };
    for (const [business, player] of [
      [{ ...sede, webBookingRadiusKm: null }, lejos],
      [{ ...sede, latitude: null, longitude: null, city: null }, lejos],
      [sede, { cityId: 'flo', city: { latitude: null, longitude: null } }],
      [sede, { cityId: 'med', city: florencia }],
    ] as const) {
      expect(() => assertWithinRadius(business, player)).not.toThrow();
    }
  });
});
