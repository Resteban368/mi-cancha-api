// Un solo dominio para las páginas web: micanchaapp.com y app.micanchaapp.com redirigen a www.
// Es una lista de lo que SÍ se redirige: /api (la usan las apps), /admin, los archivos y
// cualquier otra ruta siguen respondiendo en el dominio donde se piden.

const OTROS_DOMINIOS = new Set(['micanchaapp.com', 'app.micanchaapp.com']);

const PAGINAS =
  /^(\/|\/(terminos|privacidad|software-para-canchas-sinteticas|como-administrar-una-cancha-sintetica|politica-de-datos)\/?|\/reservar(\/[^.]*)?)$/;

interface Peticion {
  method: string;
  hostname: string;
  path: string;
  originalUrl: string;
}

export function wwwRedirect(
  req: Peticion,
  res: { redirect(status: number, url: string): void },
  next: () => void,
): void {
  const esLectura = req.method === 'GET' || req.method === 'HEAD';
  if (esLectura && OTROS_DOMINIOS.has(req.hostname) && PAGINAS.test(req.path)) {
    res.redirect(301, `https://www.micanchaapp.com${req.originalUrl}`);
    return;
  }
  next();
}
