import {
  lastLocalDays,
  offsetMinutes,
  startOfLocalDay,
} from './widget-stats.service.js';
import { sameKey, validKey } from './widget.controller.js';

describe('widget helpers', () => {
  it('convierte el desfase a minutos', () => {
    expect(offsetMinutes('-05:00')).toBe(-300);
    expect(offsetMinutes('+05:30')).toBe(330);
  });

  it('el día local empieza a las 05:00 UTC en Colombia', () => {
    // 2026-12-15 02:00 UTC = 14 dic 21:00 en Colombia.
    expect(
      startOfLocalDay(new Date('2026-12-15T02:00:00Z'), '-05:00').toISOString(),
    ).toBe('2026-12-14T05:00:00.000Z');
    expect(
      startOfLocalDay(new Date('2026-12-15T12:00:00Z'), '-05:00').toISOString(),
    ).toBe('2026-12-15T05:00:00.000Z');
  });

  it('lista los últimos días locales hasta hoy', () => {
    expect(
      lastLocalDays(new Date('2026-12-15T02:00:00Z'), '-05:00', 3),
    ).toEqual(['2026-12-12', '2026-12-13', '2026-12-14']);
  });

  it('compara la clave sin aceptar vacías ni distintas', () => {
    expect(sameKey('abc', 'abc')).toBe(true);
    expect(sameKey('abd', 'abc')).toBe(false);
    expect(sameKey('ab', 'abc')).toBe(false);
    expect(sameKey(undefined, 'abc')).toBe(false);
  });

  it('acepta cualquiera de las claves configuradas (rotación)', () => {
    expect(validKey('nueva', 'vieja, nueva')).toBe(true);
    expect(validKey('vieja', 'vieja,nueva')).toBe(true);
    expect(validKey('otra', 'vieja,nueva')).toBe(false);
    expect(validKey('', ',')).toBe(false);
  });
});
