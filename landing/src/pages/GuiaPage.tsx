import { Footer } from '../components/Footer';
import { CtaLink } from '../components/ui';

// Guía para dueños que buscan «cómo administrar una cancha sintética». Consejos generales, sin
// cifras inventadas; Mi Cancha aparece solo al final.

const SECCIONES: { titulo: string; intro: string; puntos: string[] }[] = [
  {
    titulo: 'Fija horarios y tarifas por escrito',
    intro: 'Antes de recibir la primera reserva, deja claro qué vendes y a qué precio.',
    puntos: [
      'Define a qué hora abres y cierras cada día, y cuánto dura un turno.',
      'Cobra distinto las horas de más demanda (noches y fines de semana) y las horas flojas.',
      'Publica las tarifas donde el cliente las vea, para no repetirlas en cada mensaje.',
    ],
  },
  {
    titulo: 'Lleva una sola agenda',
    intro: 'Los cruces de turnos salen de anotar en dos sitios: un cuaderno, un chat y la memoria de quien atiende.',
    puntos: [
      'Todas las reservas, lleguen por donde lleguen, van a la misma agenda.',
      'Anota nombre, celular, cancha, hora, valor y lo que ya se pagó.',
      'Quien esté en turno debe poder verla y actualizarla.',
    ],
  },
  {
    titulo: 'Pide anticipo y escribe las reglas de cancelación',
    intro: 'Un turno apartado que nadie usa es una hora que no vuelve.',
    puntos: [
      'Decide cuánto anticipo pides y en qué plazo debe llegar.',
      'Di con cuánta anticipación se puede cancelar y qué pasa con el dinero.',
      'Confirma el turno por escrito y recuérdalo el mismo día.',
    ],
  },
  {
    titulo: 'Cuadra la caja todos los días',
    intro: 'Las diferencias se encuentran fácil el mismo día y casi nunca un mes después.',
    puntos: [
      'Registra cada pago con su método: efectivo, transferencia, Nequi, Daviplata o datáfono.',
      'Al cerrar, compara el efectivo contado con el que debería haber.',
      'Separa lo del alquiler de la cancha de lo que vendes en la tienda.',
      'Revisa quién quedó debiendo antes de que se te olvide.',
    ],
  },
  {
    titulo: 'Llena las horas flojas',
    intro: 'La cancha cuesta lo mismo esté ocupada o vacía.',
    puntos: [
      'Mira qué días y horas quedan libres con más frecuencia.',
      'Ofrece en esas horas turnos fijos a colegios, empresas, escuelas de fútbol o grupos de amigos.',
      'Publica en tus redes los horarios libres del día.',
    ],
  },
  {
    titulo: 'Cuida la cancha y al cliente',
    intro: 'Quien juega cómodo vuelve y trae a otros.',
    puntos: [
      'Programa la limpieza, el cepillado de la grama y la revisión de mallas y luces.',
      'Ten balones, petos e hidratación a la mano.',
      'Responde rápido: si el jugador no recibe respuesta, reserva en otra parte.',
    ],
  },
];

export function GuiaPage() {
  return (
    <>
      <header className="sticky top-0 z-40 border-b border-border bg-bg/80 backdrop-blur-md">
        <nav className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <a href="/" aria-label="Mi Cancha, inicio">
            <img src="/brand/logo-h-light.png" alt="Mi Cancha" width={198} height={36} className="h-9 w-auto dark:hidden" />
            <img src="/brand/logo-h-dark.png" alt="" aria-hidden="true" width={198} height={36} className="hidden h-9 w-auto dark:block" />
          </a>
          <CtaLink href="/#registro">Prueba gratis</CtaLink>
        </nav>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-14 sm:px-6">
        <article className="text-base leading-relaxed text-fg-2">
          <p className="text-xs font-bold tracking-[0.18em] text-accent-text uppercase">Guía para dueños</p>
          <h1 className="mt-3 text-4xl leading-tight font-extrabold tracking-tight text-fg">
            Cómo administrar una cancha sintética
          </h1>
          <p className="mt-4">
            Administrar una cancha es, sobre todo, no perder turnos ni plata. Estas son seis prácticas que puedes
            aplicar desde hoy, uses cuaderno o un sistema.
          </p>

          {SECCIONES.map(({ titulo, intro, puntos }, i) => (
            <section key={titulo} className="mt-10">
              <h2 className="text-xl font-extrabold text-fg">
                {i + 1}. {titulo}
              </h2>
              <p className="mt-3">{intro}</p>
              <ul className="mt-3 list-disc space-y-2 pl-5">
                {puntos.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </section>
          ))}

          <section className="mt-12 rounded-2xl border border-accent/40 bg-accent-soft p-6">
            <h2 className="text-xl font-extrabold text-fg">Si quieres que esto se lleve solo</h2>
            <p className="mt-3">
              Mi Cancha junta la agenda, los pagos y los saldos de tus clientes, y deja que los jugadores reserven
              desde tu link. Mira qué incluye y cuánto cuesta el{' '}
              <a href="/software-para-canchas-sinteticas/" className="font-semibold text-accent-text underline">
                software para canchas sintéticas
              </a>
              .
            </p>
            <div className="mt-5">
              <CtaLink href="/#registro">Prueba gratis 15 días</CtaLink>
            </div>
          </section>
        </article>
      </main>

      <Footer />
    </>
  );
}
