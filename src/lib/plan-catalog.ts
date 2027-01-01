// Single source of truth for Wacatalog commercial plan data.
// DB: seeded in migrations 023, 042, 048, 051, 057, 060, 068.
// Any UI that displays plan information MUST use this file — never hardcode
// prices or limits elsewhere to avoid contradictions.
//
// Active plans (vigentes para nuevas contrataciones desde 2027-01-01):
//   Esencial     (wac-esencial-2027)     US$29 · 100 prod · 1 usuario · con carrito
//   Negocio      (wac-negocio-2027)      US$49 · 300 prod · 5 usuarios · importador + vendedores
//   Distribuidor (wac-distribuidor-2027) US$79 · 600 prod · 10 usuarios · funciones Negocio + soporte
//   Personalizado (wac-personalizado-2027) Desde US$99 · según cotización
//
// Clientes existentes conservan sus condiciones contratadas.
// Los planes anteriores (wac-esencial, wac-ventas, wac-negocio, wac-emprendimiento) quedan
// archivados en la DB (is_active=false) — sus suscripciones siguen vigentes e intactas.
//
// Planes privados de clientes específicos:
//   baruj-personalizado: USD 60 · 600 prod (BARUJ HASHEN YESHUA)
//   baruj-full-50: USD 50 · 400 prod

export type ActivePlanCode =
  | "wac-esencial-2027"
  | "wac-negocio-2027"
  | "wac-distribuidor-2027"
  | "wac-personalizado-2027";

export type LegacyPlanCode =
  | "wac-esencial"
  | "wac-ventas"
  | "wac-negocio"
  | "wac-emprendimiento"
  | "wac-personalizado"
  | "inicio"
  | "negocio"
  | "acompanado"
  | "esencial"
  | "profesional"
  | "premium"
  | "wac-personalizado-legacy";

export type PlanCode = ActivePlanCode | LegacyPlanCode;

/** Full feature set of a plan — drives all UI and server-side enforcement. */
export interface PlanDefinition {
  code:                    PlanCode;
  name:                    string;
  price_cents:             number;
  currency:                string;

  // Limits (enforced server-side)
  max_products:            number;
  max_members:             number;
  max_images_per_product:  number;

  // Feature flags (enforced server-side)
  orders_included:         boolean;
  variants_included:       boolean;
  custom_domain_included:  boolean;
  importer_included?:      boolean;
  multi_seller_included?:  boolean;

  // UI/commercial
  description_short:       string;
  features:                string[];
  badge?:                  string;
  plan_visible_publicly:   boolean;
  periodicity_note:        string;
  price_label?:            string;   // override for custom price display (e.g., "desde US$99")

  // Contact flow
  contact_subject:         string;
  wa_message:              string;

  // Flags
  is_legacy?:              boolean;
  is_personalizado?:       boolean;  // cannot be self-contracted; CTA = "Solicitar propuesta"
  is_distribuidor?:        boolean;

  // Internal
  allowed_roles?:          string[];
}

// ── ACTIVE PUBLIC PLANS 2027 ──────────────────────────────────────
// Disponibles para nuevas contrataciones. Mostrados en la landing page.

export const PLAN_CATALOG: readonly PlanDefinition[] = [
  {
    code:         "wac-esencial-2027",
    name:         "Esencial",
    price_cents:  2900,
    currency:     "USD",
    max_products: 100,
    max_members:  1,
    max_images_per_product: 5,
    orders_included:         true,
    variants_included:       true,
    custom_domain_included:  false,
    importer_included:       false,
    multi_seller_included:   false,
    plan_visible_publicly:   true,
    periodicity_note:        "Mensual.",
    description_short: "Catálogo digital hasta 100 productos. Carrito y pedidos por WhatsApp.",
    features: [
      "Hasta 100 productos activos",
      "Hasta 5 fotos por producto",
      "Carrito con pedido organizado por WhatsApp",
      "Variantes: talla, color, modelo",
      "Categorías y buscador",
      "1 acceso al panel",
    ],
    contact_subject: "Solicitud: Plan Esencial",
    wa_message: "Hola, me interesa el plan Esencial de Wa Catálogo — hasta 100 productos con carrito. ¿Me dan más información?",
  },
  {
    code:         "wac-negocio-2027",
    name:         "Negocio",
    price_cents:  4900,
    currency:     "USD",
    max_products: 300,
    max_members:  5,
    max_images_per_product: 8,
    orders_included:         true,
    variants_included:       true,
    custom_domain_included:  false,
    importer_included:       true,
    multi_seller_included:   true,
    plan_visible_publicly:   true,
    periodicity_note:        "Mensual.",
    badge: "Recomendado",
    description_short: "Mayor catálogo, importador masivo y varios vendedores por WhatsApp.",
    features: [
      "Hasta 300 productos activos",
      "Hasta 8 fotos por producto",
      "Carrito con pedido organizado por WhatsApp",
      "Variantes: talla, color, modelo",
      "Importador masivo de productos",
      "Varios vendedores de WhatsApp",
      "Categorías y buscador",
      "Hasta 5 accesos al panel",
    ],
    contact_subject: "Solicitud: Plan Negocio",
    wa_message: "Hola, me interesa el plan Negocio de Wa Catálogo — hasta 300 productos con importador. ¿Me dan más información?",
  },
  {
    code:         "wac-distribuidor-2027",
    name:         "Distribuidor",
    price_cents:  7900,
    currency:     "USD",
    max_products: 600,
    max_members:  10,
    max_images_per_product: 8,
    orders_included:         true,
    variants_included:       true,
    custom_domain_included:  false,
    importer_included:       true,
    multi_seller_included:   true,
    plan_visible_publicly:   true,
    periodicity_note:        "Mensual.",
    is_distribuidor:         true,
    description_short: "Mayor capacidad y soporte prioritario. Incluye todas las funciones del plan Negocio.",
    features: [
      "Hasta 600 productos activos",
      "Hasta 8 fotos por producto",
      "Carrito con pedido organizado por WhatsApp",
      "Variantes: talla, color, modelo",
      "Importador masivo de productos",
      "Varios vendedores de WhatsApp",
      "Categorías y buscador",
      "Hasta 10 accesos al panel",
      "Soporte prioritario",
    ],
    contact_subject: "Solicitud: Plan Distribuidor",
    wa_message: "Hola, me interesa el plan Distribuidor de Wa Catálogo — hasta 600 productos. ¿Me dan más información?",
  },
  {
    code:         "wac-personalizado-2027",
    name:         "Personalizado",
    price_cents:  9900,
    currency:     "USD",
    max_products: 100,
    max_members:  2,
    max_images_per_product: 8,
    orders_included:         true,
    variants_included:       true,
    custom_domain_included:  false,
    importer_included:       false,
    multi_seller_included:   false,
    plan_visible_publicly:   true,
    periodicity_note:        "Mensual. Condiciones según cotización.",
    is_personalizado:        true,
    price_label:             "desde US$99",
    description_short: "Capacidad y alcance definidos mediante cotización. La implementación se cotiza aparte.",
    features: [
      "Capacidad según volumen de catálogo",
      "Carrito con pedido organizado por WhatsApp",
      "Importador, variantes y vendedores según acuerdo",
      "Accesos al panel según acuerdo",
    ],
    contact_subject: "Solicitud: Plan Personalizado",
    wa_message: "Hola, me interesa consultar una propuesta personalizada de Wa Catálogo. ¿Pueden orientarme?",
  },
] as const;

// ── LEGACY PLANS ──────────────────────────────────────────────────
// Planes anteriores archivados. Suscripciones existentes permanecen activas
// e intactas. No disponibles para nuevas contrataciones.

export const PLAN_CATALOG_LEGACY: readonly PlanDefinition[] = [
  // ── Planes wac-* previos (archivados 2027-01-01) ──
  {
    code: "wac-emprendimiento", name: "Emprendimiento", price_cents: 1000, currency: "USD",
    max_products: 30, max_members: 1, max_images_per_product: 5,
    orders_included: true, variants_included: true, custom_domain_included: false,
    plan_visible_publicly: false, periodicity_note: "Plan archivado.",
    description_short: "Plan archivado.", features: [],
    contact_subject: "Consulta sobre plan anterior", wa_message: "Hola, tengo el plan Emprendimiento y quiero consultar mis opciones.",
    is_legacy: true,
  },
  {
    code: "wac-esencial", name: "Esencial (anterior)", price_cents: 2000, currency: "USD",
    max_products: 50, max_members: 1, max_images_per_product: 5,
    orders_included: false, variants_included: false, custom_domain_included: false,
    plan_visible_publicly: false, periodicity_note: "Plan archivado.",
    description_short: "Plan archivado.", features: [],
    contact_subject: "Consulta sobre plan anterior", wa_message: "Hola, tengo el plan Esencial anterior y quiero consultar el plan actual.",
    is_legacy: true,
  },
  {
    code: "wac-ventas", name: "Ventas (anterior)", price_cents: 3500, currency: "USD",
    max_products: 200, max_members: 1, max_images_per_product: 5,
    orders_included: true, variants_included: true, custom_domain_included: false,
    plan_visible_publicly: false, periodicity_note: "Plan archivado.",
    description_short: "Plan archivado.", features: [],
    contact_subject: "Consulta sobre plan anterior", wa_message: "Hola, tengo el plan Ventas anterior y quiero consultar el plan actual.",
    is_legacy: true,
  },
  {
    code: "wac-negocio", name: "Negocio (anterior)", price_cents: 6000, currency: "USD",
    max_products: 500, max_members: 3, max_images_per_product: 8,
    orders_included: true, variants_included: true, custom_domain_included: true,
    plan_visible_publicly: false, periodicity_note: "Plan archivado.",
    description_short: "Plan archivado.", features: [],
    contact_subject: "Consulta sobre plan anterior", wa_message: "Hola, tengo el plan Negocio anterior y quiero consultar el plan actual.",
    is_legacy: true,
  },
  {
    code: "wac-personalizado", name: "Particular (anterior)", price_cents: 2000, currency: "USD",
    max_products: 100, max_members: 2, max_images_per_product: 5,
    orders_included: false, variants_included: false, custom_domain_included: false,
    plan_visible_publicly: false, periodicity_note: "Plan archivado.",
    description_short: "Plan archivado.", features: [],
    contact_subject: "Consulta sobre plan anterior", wa_message: "Hola, tengo un plan particular y quiero consultar el plan actual.",
    is_legacy: true, is_personalizado: true,
  },
  // ── Planes heredados históricos (ya inactivos) ──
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
    code: "esencial", name: "Esencial (2026)", price_cents: 2000, currency: "USD",
    max_products: 100, max_members: 1, max_images_per_product: 5,
    orders_included: false, variants_included: false, custom_domain_included: false,
    plan_visible_publicly: false, periodicity_note: "Plan heredado.",
    description_short: "Plan heredado.", features: [],
    contact_subject: "Cambio desde plan heredado", wa_message: "Hola, tengo el plan Esencial 2026 y quiero consultar el nuevo plan.",
    is_legacy: true,
  },
  {
    code: "profesional", name: "Profesional (2026)", price_cents: 3000, currency: "USD",
    max_products: 200, max_members: 5, max_images_per_product: 5,
    orders_included: false, variants_included: false, custom_domain_included: false,
    plan_visible_publicly: false, periodicity_note: "Plan heredado.",
    description_short: "Plan heredado.", features: [],
    contact_subject: "Cambio desde plan heredado", wa_message: "Hola, tengo el plan Profesional 2026 y quiero consultar el nuevo plan.",
    is_legacy: true,
  },
  {
    code: "premium", name: "Premium (2026)", price_cents: 5000, currency: "USD",
    max_products: 400, max_members: 10, max_images_per_product: 5,
    orders_included: false, variants_included: false, custom_domain_included: false,
    plan_visible_publicly: false, periodicity_note: "Plan heredado.",
    description_short: "Plan heredado.", features: [],
    contact_subject: "Cambio desde plan heredado", wa_message: "Hola, tengo el plan Premium 2026 y quiero consultar el nuevo plan.",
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

/** All plans (active public + legacy) — used for internal lookups. */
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
  if (plan.price_label) return plan.price_label;
  if (plan.price_cents === 0) return "Gratis";
  const dollars = plan.price_cents / 100;
  return dollars % 1 === 0 ? `US$${dollars}` : `US$${dollars.toFixed(2)}`;
}

/** Returns true if a plan code belongs to a legacy/archived plan. */
export function isPlanLegacy(code: string | null | undefined): boolean {
  if (!code) return false;
  const plan = PLAN_CATALOG_ALL.find((p) => p.code === code);
  return plan?.is_legacy === true;
}
