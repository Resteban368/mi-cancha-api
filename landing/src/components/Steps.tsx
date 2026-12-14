import { Reveal } from './Reveal';
import { SectionTitle } from './ui';

import { Icon, type IconName } from './Icon';

const PASOS: { icono: IconName; titulo: string; texto: string }[] = [
  {
    icono: 'cancha',
    titulo: 'Crea tu negocio',
    texto: 'Elige departamento y ciudad, agrega tus canchas y define horarios y tarifas. La primera foto es la portada.',
  },
  {
    icono: 'whatsapp',
    titulo: 'Comparte tu link',
    texto: 'Tu página de reservas tiene su propio enlace. Ponlo en WhatsApp, Instagram o donde te escriban.',
  },
  {
    icono: 'check',
    titulo: 'Recibe y controla',
    texto: 'Los jugadores reservan solos. Tú apruebas los pagos, marcas la asistencia y ves todo en tu agenda.',
  },
];

export function Steps() {
  return (
    <section id="como" className="border-y border-border bg-surface-2/40 px-4 py-20 sm:px-6">
      <div className="mx-auto max-w-6xl">
        <SectionTitle
          eyebrow="Cómo funciona"
          title="Así funciona Mi Cancha, en menos de un minuto."
          lead="Reservas en línea, cobros registrados y un inventario con informes de saldo y valoración: un vistazo rápido al panel, pensado para verlo desde el celular."
        />

        <Reveal className="mx-auto mt-10 w-full max-w-[300px]">
          <div className="overflow-hidden rounded-[2rem] border border-border bg-surface shadow-2xl shadow-black/40">
            <video
              className="block h-auto w-full"
              controls
              playsInline
              preload="none"
              poster="/video/como-funciona-poster.jpg"
              aria-label="Video: cómo funciona Mi Cancha, con reservas, cobros e inventario"
            >
              <source src="/video/como-funciona.mp4" type="video/mp4" />
            </video>
          </div>
          <p className="mt-4 text-center text-sm text-fg-3">
            Incluye el módulo de ventas e inventario, con informes de saldo y valoración descargables en PDF o Excel.
          </p>
        </Reveal>

        <h3 className="mt-16 text-center text-xs font-bold tracking-[0.18em] text-fg-3 uppercase">En 3 pasos</h3>
        <ol className="mt-6 grid gap-5 md:grid-cols-3">
          {PASOS.map((paso, i) => (
            <Reveal key={paso.titulo} delay={i * 120}>
              <li className="h-full list-none rounded-3xl border border-border bg-surface p-7">
                <div className="flex items-center justify-between">
                  <span className="text-4xl font-extrabold text-accent-text">{i + 1}</span>
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent-soft text-accent-text">
                    <Icon name={paso.icono} />
                  </span>
                </div>
                <h3 className="mt-4 text-xl font-extrabold">{paso.titulo}</h3>
                <p className="mt-3 text-sm leading-relaxed text-fg-2 sm:text-base">{paso.texto}</p>
              </li>
            </Reveal>
          ))}
        </ol>
      </div>
    </section>
  );
}
