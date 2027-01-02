import { useEffect } from 'react';
import { useLocation } from 'react-router';

const SITIO = 'https://www.micanchaapp.com/reservar';

/** Páginas de cuenta: no deben salir en Google. Se mira el último tramo, así cubre también /:slug/… */
const PRIVADAS = new Set([
  'ingresar',
  'registro',
  'recuperar',
  'bienvenida',
  'perfil',
  'reservas',
  'cupones',
  'mis-sedes',
  'mis-reservas',
]);

/** Pone noindex en las páginas de cuenta y la dirección canónica (en www) en las demás. */
export function useSeo() {
  const { pathname } = useLocation();

  useEffect(() => {
    const privada = PRIVADAS.has(pathname.split('/').filter(Boolean).at(-1) ?? '');
    const tag = document.createElement(privada ? 'meta' : 'link');
    if (privada) {
      tag.setAttribute('name', 'robots');
      tag.setAttribute('content', 'noindex');
    } else {
      tag.setAttribute('rel', 'canonical');
      tag.setAttribute('href', `${SITIO}${pathname}`);
    }
    document.head.append(tag);
    return () => tag.remove();
  }, [pathname]);
}
