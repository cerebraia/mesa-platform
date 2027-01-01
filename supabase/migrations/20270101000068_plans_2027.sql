-- Migration 068: Plan catalog 2027
--
-- Cuatro planes públicos para nuevas contrataciones desde 2027-01-01.
-- Esencial $29, Negocio $49, Distribuidor $79, Personalizado desde $99.
--
-- CONSERVACIÓN DE CLIENTES EXISTENTES:
--   Los planes anteriores se archivan (is_active=false, plan_visible_publicly=false).
--   No se modifica ninguna suscripción existente. Los clientes actuales conservan
--   sus condiciones: plan_id, precio, límite, funciones, fechas y historial.
--
--   Planes protegidos explícitamente (NO se tocan):
--     baruj-personalizado  — USD 60 / 600 prod (BARUJ)
--     baruj-full-50        — USD 50 / 400 prod
--     wac-personalizado-legacy — plan particular heredado
--     inicio, negocio, acompanado, esencial, profesional, premium — ya inactivos
--
-- Idempotente: re-ejecutar no duplica planes ni cambia suscripciones.

-- ── 1. Nuevas columnas de feature flags ──────────────────────────
ALTER TABLE plans
  ADD COLUMN IF NOT EXISTS importer_included    boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS multi_seller_included boolean NOT NULL DEFAULT false;

-- ── 2. Insertar planes 2027 ───────────────────────────────────────
INSERT INTO plans (
  plan_code, name, description,
  price_cents, currency, max_products, max_members,
  max_images_per_product,
  orders_included, variants_included, custom_domain_included,
  importer_included, multi_seller_included,
  plan_visible_publicly,
  periodicity_note,
  allowed_roles, is_active, is_test
) VALUES
  (
    'wac-esencial-2027',
    'Esencial',
    'Catálogo digital hasta 100 productos. Carrito y pedidos por WhatsApp.',
    2900, 'USD', 100, 1,
    5, true, true, false,
    false, false,
    true,
    'Mensual. Precio vigente para nuevas contrataciones desde enero 2027.',
    ARRAY['owner'], true, false
  ),
  (
    'wac-negocio-2027',
    'Negocio',
    'Hasta 300 productos, importador masivo y varios vendedores por WhatsApp.',
    4900, 'USD', 300, 5,
    8, true, true, false,
    true, true,
    true,
    'Mensual. Precio vigente para nuevas contrataciones desde enero 2027.',
    ARRAY['owner','attention'], true, false
  ),
  (
    'wac-distribuidor-2027',
    'Distribuidor',
    'Hasta 600 productos. Funciones del plan Negocio más soporte prioritario.',
    7900, 'USD', 600, 10,
    8, true, true, false,
    true, true,
    true,
    'Mensual. Precio vigente para nuevas contrataciones desde enero 2027.',
    ARRAY['owner','attention','kitchen'], true, false
  ),
  (
    'wac-personalizado-2027',
    'Personalizado',
    'Capacidad y alcance definidos mediante cotización. Desde USD 99 al mes.',
    9900, 'USD', 100, 2,
    8, true, true, false,
    false, false,
    true,
    'Mensual. Condiciones individuales según cotización aprobada.',
    ARRAY['owner'], true, false
  )
ON CONFLICT (plan_code) DO UPDATE
  SET name                    = EXCLUDED.name,
      description             = EXCLUDED.description,
      price_cents             = EXCLUDED.price_cents,
      max_products            = EXCLUDED.max_products,
      max_members             = EXCLUDED.max_members,
      max_images_per_product  = EXCLUDED.max_images_per_product,
      orders_included         = EXCLUDED.orders_included,
      variants_included       = EXCLUDED.variants_included,
      custom_domain_included  = EXCLUDED.custom_domain_included,
      importer_included       = EXCLUDED.importer_included,
      multi_seller_included   = EXCLUDED.multi_seller_included,
      plan_visible_publicly   = EXCLUDED.plan_visible_publicly,
      periodicity_note        = EXCLUDED.periodicity_note,
      allowed_roles           = EXCLUDED.allowed_roles,
      is_active               = EXCLUDED.is_active;

-- ── 3. Archivar planes públicos anteriores ────────────────────────
-- Solo los reemplazados por la nueva oferta 2027.
-- Las suscripciones existentes que los referencian permanecen activas e intactas.
UPDATE plans
SET is_active             = false,
    plan_visible_publicly = false
WHERE plan_code IN (
    'wac-emprendimiento',  -- $10 / 30 prod (reemplazado)
    'wac-esencial',        -- $20 / 50 prod (reemplazado)
    'wac-ventas',          -- $35 / 200 prod (reemplazado)
    'wac-negocio',         -- $60 / 500 prod (reemplazado)
    'wac-personalizado'    -- $20 / 100 prod (reemplazado)
  )
  AND is_test = false;

-- ── 4. Protección explícita: planes de clientes específicos ────────
-- Estas filas NO deben modificarse por esta migración ni por las siguientes.
-- Se documenta la condición esperada; no se toca ningún valor.
--
-- baruj-personalizado: price_cents=6000 / max_products=600 / is_active=true
-- baruj-full-50:       price_cents=5000 / max_products=400 / is_active=true
-- wac-personalizado-legacy: price_cents=2000 / max_products=100 / is_active=true
--
-- Verificación informativa (ejecutar manualmente si se necesita):
-- SELECT plan_code, name, price_cents, max_products, is_active, plan_visible_publicly, is_test
-- FROM plans WHERE is_test = false ORDER BY is_active DESC, price_cents;
