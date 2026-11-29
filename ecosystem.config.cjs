// Configuración de pm2 para producción en el VPS.
//
// IMPORTANTE: instances: 1 y exec_mode: 'fork' son a propósito. El rate
// limiting (@nestjs/throttler), la caché de cuentas bloqueadas y el
// bloqueo de concurrencia del refresh token son todos en memoria del
// proceso: con más de una instancia cada una llevaría su propia cuenta y
// esas protecciones dejarían de ser correctas. Si en algún momento se
// necesita escalar a varias instancias, hay que mover esos tres estados a
// un store compartido (Redis) primero.
module.exports = {
  apps: [
    {
      name: 'mi-cancha-api',
      script: 'dist/main.js',
      cwd: __dirname,
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_memory_restart: '400M',
      env: {
        NODE_ENV: 'production',
      },
    },
  ],
};
