import { Matches } from 'class-validator';

/** Mínimo 8 caracteres (ya lo exige @MinLength aparte) con letras y números. */
const STRONG_PASSWORD = /^(?=.*[A-Za-z])(?=.*\d).*$/;

export const PASSWORD_POLICY_MESSAGE =
  'La contraseña debe combinar letras y números (no puede ser solo números, como la cédula)';

/**
 * Exige letras y números en una contraseña NUEVA (registro, cambio o
 * recuperación). No se aplica al login: una cuenta creada por un negocio usa
 * la cédula (solo números) como clave inicial hasta que el jugador la
 * cambie, y esa cédula tiene que seguir pudiendo iniciar sesión.
 */
export function IsStrongPassword() {
  return Matches(STRONG_PASSWORD, { message: PASSWORD_POLICY_MESSAGE });
}
