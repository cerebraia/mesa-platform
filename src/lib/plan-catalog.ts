// Single source of truth for Wacatalog commercial plan data.
// DB: seeded in migration 023, updated in migrations 042 and 048.
// Any UI that displays plan information MUST use this file — never hardcode
// prices or limits elsewhere to avoid contradictions.
//
// Plans (2026-11-30):
//   Esencial (inicio)   US$9.99/mes  · hasta 50  productos
//   Negocio  (negocio)  US$29.99/mes · hasta 200 productos
//   Pro      (acompanado) US$59.99/mes · hasta 400 productos

export type PlanCode = "inicio" | "negocio" | "acompanado";

export interface PlanDefinition {
  code:              PlanCode;
  name:              string;
  price_cents:       number;
  currency:          string;
  max_products:      number;
  max_members:       number;
  allowed_roles:     string[];
  description_short: string;
  features:          string[];
  badge?:            string;
  contact_subject:   string;
  wa_message:        string;
}

// Services included in ALL plans (shown in one-page and panels):
//   · Configuración inicial del catálogo
//   · Carga inicial de productos con fotos y datos entregados por el cliente
//   · Preparación SEO para rastreo e indexación por Google
//   · Mantenimiento del servicio
//   · Soporte ante problemas o dudas de uso
//   · Acceso al panel para que el cliente actualice su catálogo

export const PLAN_CATALOG: readonly PlanDefinition[] = [
  {
    code:         "inicio",
    name:         "Wacatalog Esencial",
    price_cents:  999,
    currency:     "USD",
    max_products: 50,
    max_members:  1,
    allowed_roles: ["owner"],
    description_short: "Tu catálogo configurado, cargado y listo para compartir.",
    features: [
      "Hasta 50 productos con fotos y datos",
      "Configuración inicial del catálogo",
      "Carga inicial con el material que nos envíes",
      "Preparación SEO para Google",
      "Logo, portada y colores de tu marca",
      "Enlace para compartir en redes y WhatsApp",
      "Acceso al panel para actualizar tu catálogo",
      "Mantenimiento y soporte incluidos",
    ],
    contact_subject: "Solicitud de catálogo: Wacatalog Esencial",
    wa_message: "Hola, quiero contratar el plan Esencial de Wacatalog — US$9.99/mes, hasta 50 productos. ¿Me pueden dar más información?",
  },
  {
    code:         "negocio",
    name:         "Wacatalog Negocio",
    price_cents:  2999,
    currency:     "USD",
    max_products: 200,
    max_members:  5,
    allowed_roles: ["owner", "attention", "kitchen"],
    description_short: "Mayor capacidad para tu catálogo.",
    badge: "Recomendado",
    features: [
      "Hasta 200 productos con fotos y datos",
      "Configuración inicial del catálogo",
      "Carga inicial con el material que nos envíes",
      "Preparación SEO para Google",
      "Logo, portada y colores de tu marca",
      "Enlace para compartir en redes y WhatsApp",
      "Hasta 5 usuarios: propietario, atención y cocina",
      "Acceso al panel para actualizar tu catálogo",
      "Mantenimiento y soporte incluidos",
    ],
    contact_subject: "Solicitud de catálogo: Wacatalog Negocio",
    wa_message: "Hola, quiero contratar el plan Negocio de Wacatalog — US$29.99/mes, hasta 200 productos. ¿Me pueden dar más información?",
  },
  {
    code:         "acompanado",
    name:         "Wacatalog Pro",
    price_cents:  5999,
    currency:     "USD",
    max_products: 400,
    max_members:  10,
    allowed_roles: ["owner", "attention", "kitchen"],
    description_short: "El mayor catálogo de la plataforma.",
    features: [
      "Hasta 400 productos con fotos y datos",
      "Configuración inicial del catálogo",
      "Carga inicial con el material que nos envíes",
      "Preparación SEO para Google",
      "Logo, portada y colores de tu marca",
      "Enlace para compartir en redes y WhatsApp",
      "Hasta 10 usuarios: propietario, atención y cocina",
      "Acceso al panel para actualizar tu catálogo",
      "Mantenimiento y soporte incluidos",
    ],
    contact_subject: "Solicitud de catálogo: Wacatalog Pro",
    wa_message: "Hola, quiero contratar el plan Pro de Wacatalog — US$59.99/mes, hasta 400 productos. ¿Me pueden dar más información?",
  },
] as const;

export function getPlanByCode(code: string | null | undefined): PlanDefinition | null {
  if (!code) return null;
  return PLAN_CATALOG.find((p) => p.code === code) ?? null;
}

/** Returns a human-readable price string. */
export function formatPlanPrice(plan: PlanDefinition): string {
  if (plan.price_cents === 0) return "Gratis";
  return `US$${(plan.price_cents / 100).toFixed(2)}/mes`;
}
