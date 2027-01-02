// Los precios vigentes se editan en el admin y salen de la API (ver usePrecios). Esta tabla es solo
// el respaldo por si la API no responde durante el build.
const PRECIOS_RESPALDO = [
  89_000, 108_000, 127_000, 146_000, 165_000, 181_000, 197_000, 213_000, 229_000, 245_000, 258_000, 271_000, 284_000, 297_000, 310_000, 320_000, 330_000, 340_000, 350_000, 360_000,
];

declare global {
  // Lo define scripts/prerender.mjs con los precios leídos de la API en el build.
  var __PRECIOS__: number[] | undefined;
  var __PRECIO_VENTAS__: number | undefined;
}

export const MAX_CANCHAS = PRECIOS_RESPALDO.length;

/** Los mismos en el prerender y en la hidratación, para que React no vea diferencias. */
export const preciosIniciales = () => globalThis.__PRECIOS__ ?? PRECIOS_RESPALDO;

/** Módulo Ventas e inventario; 0 = sin precio publicado («Consultar precio»). */
export const precioVentasInicial = () => globalThis.__PRECIO_VENTAS__ ?? 0;

const pesos = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 });

/** $ 117.000 */
export const formatoPesos = (valor: number) => `$ ${pesos.format(Math.round(valor))}`;

/** $117.000, para usar dentro de una frase. */
export const pesosEnTexto = (valor: number) => `$${pesos.format(Math.round(valor))}`;
