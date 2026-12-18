// Single source of truth for Wacatalog commercial plan data.
// DB: seeded in migrations 023, 042, 048, 051, 057.
// Any UI that displays plan information MUST use this file — never hardcode
// prices or limits elsewhere to avoid contradictions.
//
// Active plans (2026-12-20):
//   Esencial     (wac-esencial)    US$20  · 50 prod  · 1 usuario  · sin carrito
//   Ventas       (wac-ventas)      US$35  · 200 prod · 1 usuario  · con carrito + variantes
//   Negocio      (wac-negocio)     US$60  · 500 prod · 3 usuarios · con carrito + variantes + dominio
//
// Personalizado (wac-personalizado): solo administrador. No visible públicamente.
//   Clientes existentes con acuerdo especial. Condiciones según contrato individual.
//
// Legacy plans (preserved for existing subscriptions, is_active=false):
//   Wacatalog Esencial  (inicio)              US$9.99/mes · 50  prod
//   Wacatalog Negocio   (negocio)             US$29.99    · 200 prod
//   Wacatalog Pro       (acompanado)          US$59.99    · 400 prod
//   Esencial legacy     (esencial)            US$20       · 100 prod
//   Profesional legacy  (profesional)         US$30       · 200 prod
//   Premium legacy      (premium)             US$50       · 400 prod
//   Particular legacy   (wac-personalizado-legacy) US$20  · 100 prod
//
// PERIODICIDAD: pendiente de confirmar. Los precios son los importes acordados;
// no asumir mensual, anual ni pago único hasta confirmación.

export type ActivePlanCode  = "wac-esencial" | "wac-ventas" | "wac-negocio" | "wac-personalizado";
export type LegacyPlanCode  = "inicio" | "negocio" | "acompanado" | "esencial" | "profesional" | "premium" | "wac-personalizado-legacy";
export type PlanCode        = ActivePlanCode | LegacyPlanCode;

/** Full feature set of a plan — drives all UI and server-side enforcement. */
export interface PlanDefinition {
  code:                    PlanCode;
  name:                    string;
  price_cents:             number;
  currency:                string;

  // Limits (enforced server-side)
  max_products:            number;    // published products
  max_members:             number;    // active panel users
  max_images_per_product:  number;    // per product

  // Feature flags (enforced server-side)
  orders_included:         boolean;   // shopping cart + WhatsApp checkout
  variants_included:       boolean;   // size/color/model selectors
  custom_domain_included:  boolean;   // admin connects domain at no extra charge

  // UI/commercial
  description_short:       string;
  features:                string[];
  badge?:                  string;    // e.g. "Recomendado"
  plan_visible_publicly:   boolean;   // false → not shown on landing page
  periodicity_note:        string;    // shown in admin, NOT on landing page

  // Contact flow
  contact_subject:         string;
  wa_message:              string;

  // Flags
  is_legacy?:              boolean;
  is_personalizado?:       boolean;   // cannot be self-contracted

  // Kept for internal use in admin forms
  allowed_roles?:          string[];
}

// ── ACTIVE PUBLIC PLANS ──────────────────────────────────────────
// Shown on landing page. Available for new subscriptions via admin.

export const PLAN_CATALOG: readonly PlanDefinition[] = [
  {
    code:         "wac-esencial",
    name:         "Esencial",
    price_cents:  2000,
    currency:     "USD",
    max_products: 50,
    max_members:  1,
    max_images_per_product: 5,
    orders_included:        false,
    variants_included:      false,
    custom_domain_included: false,
    plan_visible_publicly:  true,
    periodicity_note:       "Periodicidad pendiente de confirmar.",
    description_short: "Muestra tus productos y recibe consultas por WhatsApp.",
    features: [
      "Hasta 50 productos activos",
      "Hasta 5 fotos por producto",
      "Categorías y buscador",
      "Contacto por WhatsApp",
      "Estadísticas básicas",
      "1 acceso al panel",
    ],
    contact_subject: "Solicitud: Plan Esencial",
    wa_message: "Hola, me interesa el plan Esencial de Wacatalog — hasta 50 productos. ¿Me pueden dar más información y el precio?",
  },
  {
    code:         "wac-ventas",
    name:         "Ventas",
    price_cents:  3500,
    currency:     "USD",
    max_products: 200,
    max_members:  1,
    max_images_per_product: 5,
    orders_included:        true,
    variants_included:      true,
    custom_domain_included: false,
    plan_visible_publicly:  true,
    periodicity_note:       "Periodicidad pendiente de confirmar.",
    badge: "Recomendado",
    description_short: "Tu cliente elige productos, cantidades y variantes, y te envía el pedido organizado por WhatsApp.",
    features: [
      "Hasta 200 productos activos",
      "Hasta 5 fotos por producto",
      "Carrito con pedido organizado por WhatsApp",
      "Variantes: talla, color, modelo",
      "Categorías y buscador",
      "Estadísticas de productos consultados",
      "1 acceso al panel",
      "Dominio propio como adicional",
    ],
    contact_subject: "Solicitud: Plan Ventas",
    wa_message: "Hola, me interesa el plan Ventas de Wacatalog — hasta 200 productos con carrito. ¿Me pueden dar más información y el precio?",
  },
  {
    code:         "wac-negocio",
    name:         "Negocio",
    price_cents:  6000,
    currency:     "USD",
    max_products: 500,
    max_members:  3,
    max_images_per_product: 8,
    orders_included:        true,
    variants_included:      true,
    custom_domain_included: true,
    plan_visible_publicly:  true,
    periodicity_note:       "Periodicidad pendiente de confirmar.",
    description_short: "Mayor capacidad, más accesos al panel y conexión de dominio propio incluida.",
    features: [
      "Hasta 500 productos activos",
      "Hasta 8 fotos por producto",
      "Carrito con pedido organizado por WhatsApp",
      "Variantes: talla, color, modelo",
      "Categorías y buscador",
      "Hasta 3 accesos al panel",
      "Conexión de dominio propio incluida",
      "Registro y renovación del dominio se cobran aparte",
    ],
    contact_subject: "Solicitud: Plan Negocio",
    wa_message: "Hola, me interesa el plan Negocio de Wacatalog — hasta 500 productos con dominio incluido. ¿Me pueden dar más información y el precio?",
  },
] as const;

// ── PLAN PERSONALIZADO (admin-only, NOT on landing page) ─────────

export const PLAN_PERSONALIZADO: PlanDefinition = {
  code:         "wac-personalizado",
  name:         "Personalizado",
  price_cents:  2000,
  currency:     "USD",
  max_products: 100,
  max_members:  2,
  max_images_per_product: 5,
  orders_included:        false,
  variants_included:      false,
  custom_domain_included: false,
  plan_visible_publicly:  false,
  periodicity_note:       "Periodicidad según acuerdo individual.",
  description_short: "Plan exclusivo para clientes con acuerdo especial.",
  features: [],
  contact_subject: "Plan Personalizado",
  wa_message: "",
  is_personalizado: true,
};

// ── LEGACY PLANS (suscripciones existentes; no disponibles para nuevas contrataciones) ──

export const PLAN_CATALOG_LEGACY: readonly PlanDefinition[] = [
  {
    code: "inicio", name: "Wacatalog Esencial", price_cents: 999, currency: "USD",
    max_products: 50, max_members: 1, max_images_per_product: 5,
    orders_included: false, variants_included: false, custom_domain_included: false,
    plan_visible_publicly: false, periodicity_note: "Plan heredado.",
    description_short: "Plan heredado.", features: [],
    contact_subject: "Cambio desde plan heredado", wa_message: "Hola, tengo el plan Wacatalog Esencial y quiero consultar un cambio al plan actual.",
    is_legacy: true,
  },
  {
    code: "negocio", name: "Wacatalog Negocio", price_cents: 2999, currency: "USD",
    max_products: 200, max_members: 5, max_images_per_product: 5,
    orders_included: false, variants_included: false, custom_domain_included: false,
    plan_visible_publicly: false, periodicity_note: "Plan heredado.",
    description_short: "Plan heredado.", features: [],
    contact_subject: "Cambio desde plan heredado", wa_message: "Hola, tengo el plan Wacatalog Negocio y quiero consultar un cambio al plan actual.",
    is_legacy: true,
  },
  {
    code: "acompanado", name: "Wacatalog Pro", price_cents: 5999, currency: "USD",
    max_products: 400, max_members: 10, max_images_per_product: 5,
    orders_included: false, variants_included: false, custom_domain_included: false,
    plan_visible_publicly: false, periodicity_note: "Plan heredado.",
    description_short: "Plan heredado.", features: [],
    contact_subject: "Cambio desde plan heredado", wa_message: "Hola, tengo el plan Wacatalog Pro y quiero consultar un cambio al plan actual.",
    is_legacy: true,
  },
  {
    code: "esencial", name: "Esencial (anterior)", price_cents: 2000, currency: "USD",
    max_products: 100, max_members: 1, max_images_per_product: 5,
    orders_included: false, variants_included: false, custom_domain_included: false,
    plan_visible_publicly: false, periodicity_note: "Plan heredado.",
    description_short: "Plan heredado.", features: [],
    contact_subject: "Cambio desde plan heredado", wa_message: "Hola, tengo el plan Esencial anterior y quiero consultar el nuevo plan.",
    is_legacy: true,
  },
  {
    code: "profesional", name: "Profesional (anterior)", price_cents: 3000, currency: "USD",
    max_products: 200, max_members: 5, max_images_per_product: 5,
    orders_included: false, variants_included: false, custom_domain_included: false,
    plan_visible_publicly: false, periodicity_note: "Plan heredado.",
    description_short: "Plan heredado.", features: [],
    contact_subject: "Cambio desde plan heredado", wa_message: "Hola, tengo el plan Profesional anterior y quiero consultar el nuevo plan.",
    is_legacy: true,
  },
  {
    code: "premium", name: "Premium (anterior)", price_cents: 5000, currency: "USD",
    max_products: 400, max_members: 10, max_images_per_product: 5,
    orders_included: false, variants_included: false, custom_domain_included: false,
    plan_visible_publicly: false, periodicity_note: "Plan heredado.",
    description_short: "Plan heredado.", features: [],
    contact_subject: "Cambio desde plan heredado", wa_message: "Hola, tengo el plan Premium anterior y quiero consultar el nuevo plan.",
    is_legacy: true,
  },
  {
    code: "wac-personalizado-legacy", name: "Particular US$20 · 100 productos", price_cents: 2000, currency: "USD",
    max_products: 100, max_members: 2, max_images_per_product: 5,
    orders_included: false, variants_included: false, custom_domain_included: false,
    plan_visible_publicly: false, periodicity_note: "Plan heredado.",
    description_short: "Plan heredado.", features: [],
    contact_subject: "Plan heredado", wa_message: "",
    is_legacy: true, is_personalizado: true,
  },
] as const;

/** All plans (active public + personalizado + legacy) — used for internal lookups. */
export const PLAN_CATALOG_ALL: readonly PlanDefinition[] = [
  ...PLAN_CATALOG,
  PLAN_PERSONALIZADO,
  ...PLAN_CATALOG_LEGACY,
];

export function getPlanByCode(code: string | null | undefined): PlanDefinition | null {
  if (!code) return null;
  return PLAN_CATALOG_ALL.find((p) => p.code === code) ?? null;
}

/** Returns a human-readable price string. Never includes periodicidad (pending confirmation). */
export function formatPlanPrice(plan: PlanDefinition): string {
  if (plan.price_cents === 0) return "Gratis";
  const dollars = plan.price_cents / 100;
  return dollars % 1 === 0 ? `US$${dollars}` : `US$${dollars.toFixed(2)}`;
}
