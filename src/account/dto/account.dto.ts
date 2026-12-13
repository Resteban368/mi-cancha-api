export class AdminProfileDto {
  fullName: string;
  email: string | null;
  phone: string | null;
  roleLabel: string;
  verified: boolean;
}

export class PlanBenefitDto {
  title: string;
  detail: string;
}

export class SubscriptionDto {
  planName: string;
  /** Precio mensual en COP. */
  monthlyPrice: number;
  /** Lo que suma el módulo Ventas e inventario al mes; 0 si no se cobra. */
  salesModulePrice: number;
  /** Descuento pactado al mes en COP (0 si no hay). */
  discountAmount: number;
  /** Total a pagar al mes en COP: plan + módulos − descuento. */
  totalMonthlyPrice: number;
  since: Date;
  nextPayment: Date;
  courtLimit: number;
  /** Canchas activas en este momento. */
  courtsInUse: number;
  benefits: PlanBenefitDto[];
  /** false si está suspendido, si su prueba venció o si su plan de pago venció y pasó la gracia. */
  isActive: boolean;
  autoBilling: boolean;
  /** Fin de la prueba gratuita; null si el plan es de pago. */
  trialEndsAt: Date | null;
  /** Días que le quedan de prueba (0 si vence hoy); null si no está en prueba. */
  trialDaysLeft: number | null;
  /** La prueba ya venció: debe comprar un plan para seguir operando. */
  trialExpired: boolean;
  /** Meses de la última asignación o renovación del plan de pago; null en la prueba. */
  months: number | null;
  /** Días que le quedan al plan de pago (0 si vence hoy o está en gracia); null en la prueba. */
  planDaysLeft: number | null;
  /** El plan de pago venció pero todavía opera durante sus días de gracia. */
  inGrace: boolean;
  /** Hasta cuándo opera en gracia; null en la prueba. */
  graceEndsAt: Date | null;
  /** Venció y pasó la gracia: solo consulta hasta renovar. */
  planExpired: boolean;
  /**
   * Plan al que puede mejorar: el más barato que cuesta más que el actual;
   * null si ya tiene el plan más caro.
   */
  nextPlanName: string | null;
}

export class SalesModuleDto {
  enabled: boolean;
  /** Cuándo lo activó el super admin; null si nunca. */
  enabledAt: Date | null;
}

export class BusinessModulesDto {
  /** Ventas e inventario: productos, consumos, ventas sueltas, caja y stock. */
  sales: SalesModuleDto;
}

export class BusinessAccountDto {
  admin: AdminProfileDto;
  /** Módulos adicionales que el super admin activa por negocio. */
  modules: BusinessModulesDto;
  /** null si el negocio aún no tiene plan. */
  subscription: SubscriptionDto | null;
}
