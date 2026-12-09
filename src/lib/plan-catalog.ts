// Single source of truth for Wacatalog commercial plan data.
// DB: seeded in migration 023; versioned in migrations 042, 048, 051.
// Any UI that displays plan information MUST use this file — never hardcode
// prices or limits elsewhere to avoid contradictions.
//
// Active plans (2026-12-07):
//   Esencial    (esencial)    US$20/mes  · hasta 100 productos
//   Profesional (profesional) US$30/mes  · hasta 200 productos
//   Premium     (premium)     US$50/mes  · hasta 400 productos
//
// Legacy plans (preserved in DB for existing subscriptions, is_active=false):
//   Wacatalog Esencial (inicio)    US$9.99/mes  · 50  productos
//   Wacatalog Negocio  (negocio)   US$29.99/mes · 200 productos
//   Wacatalog Pro      (acompanado) US$59.99/mes · 400 productos

export type NewPlanCode    = "esencial" | "profesional" | "premium";
export type LegacyPlanCode = "inicio" | "negocio" | "acompanado";
export type PlanCode       = NewPlanCode | LegacyPlanCode;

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
  is_legacy?:        boolean;
}

// Services included in ALL plans (shown in one-page and panels):
//   · Configuración inicial del catálogo
//   · Carga inicial de productos con fotos y datos entregados por el cliente
//   · Preparación SEO para rastreo e indexación por Google
//   · Mantenimiento del servicio
//   · Soporte ante problemas o dudas de uso
//   · Acceso al panel para que el cliente actualice su catálogo

/** Active plans — displayed on landing page and available for new subscriptions. */
export const PLAN_CATALOG: readonly PlanDefinition[] = [
  {
    code:         "esencial",
    name:         "Esencial",
    price_cents:  2000,
    currency:     "USD",
    max_products: 100,
    max_members:  1,
    allowed_roles: ["owner"],
    description_short: "Tu catálogo configurado, cargado y listo para compartir.",
    features: [
      "Hasta 100 productos con fotos y datos",
      "Configuración inicial del catálogo",
      "Carga inicial con el material que nos envíes",
      "Preparación SEO para Google",
      "Logo, portada y colores de tu marca",
      "Enlace para compartir en redes y WhatsApp",
      "Acceso al panel para actualizar tu catálogo",
      "Mantenimiento y soporte incluidos",
    ],
    contact_subject: "Solicitud de catálogo: Esencial",
    wa_message: "Hola, quiero contratar el plan Esencial de Wacatalog — US$20/mes, hasta 100 productos. ¿Me pueden dar más información?",
  },
  {
    code:         "profesional",
    name:         "Profesional",
    price_cents:  3000,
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
    contact_subject: "Solicitud de catálogo: Profesional",
    wa_message: "Hola, quiero contratar el plan Profesional de Wacatalog — US$30/mes, hasta 200 productos. ¿Me pueden dar más información?",
  },
  {
    code:         "premium",
    name:         "Premium",
    price_cents:  5000,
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
    contact_subject: "Solicitud de catálogo: Premium",
    wa_message: "Hola, quiero contratar el plan Premium de Wacatalog — US$50/mes, hasta 400 productos. ¿Me pueden dar más información?",
  },
] as const;

/** Legacy plans — preserved for existing subscriptions; not shown publicly. */
export const PLAN_CATALOG_LEGACY: readonly PlanDefinition[] = [
  {
    code: "inicio", name: "Wacatalog Esencial", price_cents: 999, currency: "USD",
    max_products: 50, max_members: 1, allowed_roles: ["owner"],
    description_short: "Plan heredado.", features: [],
    contact_subject: "Cambio de plan heredado: Esencial",
    wa_message: "Hola, tengo el plan Esencial heredado de Wacatalog y quiero cambiar al plan actual.",
    is_legacy: true,
  },
  {
    code: "negocio", name: "Wacatalog Negocio", price_cents: 2999, currency: "USD",
    max_products: 200, max_members: 5, allowed_roles: ["owner", "attention", "kitchen"],
    description_short: "Plan heredado.", features: [],
    contact_subject: "Cambio de plan heredado: Negocio",
    wa_message: "Hola, tengo el plan Negocio heredado de Wacatalog y quiero cambiar al plan actual.",
    is_legacy: true,
  },
  {
    code: "acompanado", name: "Wacatalog Pro", price_cents: 5999, currency: "USD",
    max_products: 400, max_members: 10, allowed_roles: ["owner", "attention", "kitchen"],
    description_short: "Plan heredado.", features: [],
    contact_subject: "Cambio de plan heredado: Pro",
    wa_message: "Hola, tengo el plan Pro heredado de Wacatalog y necesito consultar un cambio o ampliación.",
    is_legacy: true,
  },
] as const;

/** All plans (active + legacy) — used for internal lookups. */
export const PLAN_CATALOG_ALL: readonly PlanDefinition[] = [
  ...PLAN_CATALOG,
  ...PLAN_CATALOG_LEGACY,
];

export function getPlanByCode(code: string | null | undefined): PlanDefinition | null {
  if (!code) return null;
  return PLAN_CATALOG_ALL.find((p) => p.code === code) ?? null;
}

/** Returns a human-readable price string. */
export function formatPlanPrice(plan: PlanDefinition): string {
  if (plan.price_cents === 0) return "Gratis";
  const dollars = plan.price_cents / 100;
  return dollars % 1 === 0
    ? `US$${dollars}/mes`
    : `US$${dollars.toFixed(2)}/mes`;
}
