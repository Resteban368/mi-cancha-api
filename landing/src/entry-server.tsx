import { StrictMode, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { App } from './App';
import { GuiaPage } from './pages/GuiaPage';
import { PrivacidadPage } from './pages/PrivacidadPage';
import { SoftwarePage } from './pages/SoftwarePage';
import { TerminosPage } from './pages/TerminosPage';

export { preguntas } from './faq';
export { fetchPrecioVentas, fetchPrecios } from './lib/api';
export { preciosIniciales } from './precios';

const html = (node: ReactNode) => renderToString(<StrictMode>{node}</StrictMode>);

/** HTML de cada página para el prerender del build (scripts/prerender.mjs). */
export function render(): string {
  return html(<App />);
}

export function renderTerminos(): string {
  return html(<TerminosPage />);
}

export function renderPrivacidad(): string {
  return html(<PrivacidadPage />);
}

export function renderSoftware(): string {
  return html(<SoftwarePage />);
}

export function renderGuia(): string {
  return html(<GuiaPage />);
}
