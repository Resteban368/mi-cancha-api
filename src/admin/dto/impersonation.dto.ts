export class SupportAccessDto {
  businessId: string;
  businessName: string;
  ownerName: string;
  /** Cuándo vence el acceso (30 minutos desde que se pidió). */
  expiresAt: Date;
  /** Enlace a la app del negocio que abre la sesión sin pedir contraseña. */
  url: string;
}
