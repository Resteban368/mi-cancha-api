import type { ReactNode } from 'react';
import { Footer } from '../components/Footer';
import { CtaLink, SectionTitle } from '../components/ui';
import { EXAMPLE_BOOKING_URL, WHATSAPP_URL } from '../config';
import { usePrecioVentas, usePrecios } from '../lib/usePrecios';
import { pesosEnTexto } from '../precios';

// Página para dueños que buscan «software para canchas sintéticas». Solo describe lo que el
// producto ya hace; los precios salen de la API, como en la portada.

const PROBLEMAS = [
  ['Dos reservas a la misma hora', 'La agenda muestra cada turno como libre, reservado o pasado, y es la misma para ti y para el jugador.'],
  ['Saldos que se olvidan', 'Cada cliente tiene su ficha, con asistencia, lo que ha pagado y lo que debe.'],
  ['Mensajes a toda hora', 'Compartes tu link por WhatsApp o Instagram y el jugador mira los horarios libres y reserva solo.'],
  ['Cuentas en un cuaderno', 'Registras o apruebas cada pago y ves ocupación, horas con más movimiento y métodos de pago.'],
] as const;

const PASOS = [
  ['Crea tu negocio', 'Te registras desde el navegador y agregas tus canchas con horarios, tarifas y fotos.'],
  ['Comparte tu link', 'Lo envías a tus clientes por WhatsApp o lo pones en tus redes.'],
  ['Recibe y controla', 'Las reservas llegan a tu agenda. También puedes reservar tú por quien te llama.'],
] as const;

export function SoftwarePage() {
  const precios = usePrecios();
  const precioVentas = usePrecioVentas();

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-border bg-bg/80 backdrop-blur-md">
        <nav className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <a href="/" aria-label="Mi Cancha, inicio">
            <img src="/brand/logo-h-light.png" alt="Mi Cancha" width={198} height={36} className="h-9 w-auto dark:hidden" />
            <img src="/brand/logo-h-dark.png" alt="" aria-hidden="true" width={198} height={36} className="hidden h-9 w-auto dark:block" />
          </a>
          <CtaLink href="/#registro">Prueba gratis</CtaLink>
        </nav>
      </header>

      <main>
        <section className="mx-auto max-w-3xl px-4 pt-16 pb-14 text-center sm:px-6">
          <h1 className="text-4xl leading-tight font-extrabold tracking-tight sm:text-5xl">
            Software para canchas sintéticas: reservas, cobros y caja
          </h1>
          <p className="mt-6 text-base text-fg-2 sm:text-lg">
            Mi Cancha lleva la agenda de tus canchas y deja que tus jugadores reserven solos. Sirve para fútbol
            sintética, pádel, vóley playa y baloncesto en toda Colombia, desde el celular o el computador y sin instalar
            nada.
          </p>
          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <CtaLink href="/#registro">Prueba gratis 15 días</CtaLink>
            <CtaLink href={EXAMPLE_BOOKING_URL} variant="ghost">
              Ver una página de reservas
            </CtaLink>
          </div>
          <p className="mt-4 text-sm text-fg-3">Sin tarjeta. Hasta 2 canchas durante la prueba.</p>
        </section>

        <Bloque>
          <SectionTitle eyebrow="Frente al cuaderno" title="Lo que el papel no hace por ti" />
          <div className="mt-10 grid gap-4 sm:grid-cols-2">
            {PROBLEMAS.map(([titulo, texto]) => (
              <Tarjeta key={titulo} titulo={titulo} texto={texto} />
            ))}
          </div>
        </Bloque>

        <Bloque>
          <SectionTitle eyebrow="Cómo se empieza" title="En tres pasos" />
          <div className="mt-10 grid gap-4 md:grid-cols-3">
            {PASOS.map(([titulo, texto], i) => (
              <Tarjeta key={titulo} titulo={`${i + 1}. ${titulo}`} texto={texto} />
            ))}
          </div>
        </Bloque>

        <Bloque>
          <SectionTitle
            eyebrow="Precios"
            title="Cuánto cuesta"
            lead="Un solo plan con todo incluido. Pagas al mes según cuántas canchas tienes."
          />
          <table className="mx-auto mt-10 w-full max-w-md text-left">
            <thead>
              <tr className="border-b border-border text-sm text-fg-3">
                <th scope="col" className="py-3 font-semibold">Canchas</th>
                <th scope="col" className="py-3 text-right font-semibold">Precio al mes</th>
              </tr>
            </thead>
            <tbody>
              {[1, 3, 5, 10, 20].map((n) => (
                <tr key={n} className="border-b border-border">
                  <th scope="row" className="py-3 font-semibold">{n}</th>
                  <td className="py-3 text-right font-extrabold">{pesosEnTexto(precios[n - 1])}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mx-auto mt-6 max-w-xl text-center text-sm text-fg-2">
            ¿Vendes bebidas o alquilas implementos? El módulo de ventas e inventario suma punto de venta, stock, caja y
            proveedores{precioVentas > 0 ? ` por ${pesosEnTexto(precioVentas)} más al mes` : ''}.{' '}
            <a href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer" className="font-semibold text-accent-text underline">
              Pídelo por WhatsApp
            </a>
            . Para otra cantidad de canchas, mira el{' '}
            <a href="/#planes" className="font-semibold text-accent-text underline">
              simulador de precios
            </a>
            .
          </p>
        </Bloque>
      </main>

      <Footer />
    </>
  );
}

function Bloque({ children }: { children: ReactNode }) {
  return <section className="mx-auto max-w-5xl px-4 py-14 sm:px-6">{children}</section>;
}

function Tarjeta({ titulo, texto }: { titulo: string; texto: string }) {
  return (
    <article className="rounded-2xl border border-border bg-surface p-6">
      <h3 className="text-lg font-extrabold">{titulo}</h3>
      <p className="mt-2 text-sm leading-relaxed text-fg-2">{texto}</p>
    </article>
  );
}
