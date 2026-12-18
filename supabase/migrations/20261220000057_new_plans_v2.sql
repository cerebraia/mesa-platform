-- Migration 057: Plan restructure v2
-- Nuevos planes: Esencial $20/50, Ventas $35/200, Negocio $60/500, Personalizado $20/100
--
-- Estrategia:
--   · INSERT nuevos planes con plan_code estable. ON CONFLICT DO UPDATE los actualiza si ya existen.
--   · Desactiva planes activos anteriores (esencial/profesional/premium) que son reemplazados.
--   · Los planes legacy con suscripciones activas (inicio/negocio/acompanado/Particular) NO se
--     tocan; sus suscripciones siguen válidas.
--   · Añade max_images_per_product (límite de fotos por producto, nuevo campo).
--   · Añade plan_visible_publicly (false = solo asignable por admin, no aparece en landing).
--   · Idempotente: re-ejecutar no duplica ni cambia suscripciones.

-- ── 1. Nuevas columnas en plans ──────────────────────────────────
ALTER TABLE plans
  ADD COLUMN IF NOT EXISTS max_images_per_product   smallint,
  ADD COLUMN IF NOT EXISTS plan_visible_publicly     boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS orders_included           boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS variants_included         boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS custom_domain_included    boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS periodicity_note          text;   -- e.g. "pendiente de confirmar"

-- Anon SELECT: solo el catálogo público los necesita para nada; sin GRANT → solo admin y owner los leen.
-- Los límites se aplican server-side; el anon nunca consulta esta tabla directamente.

-- ── 2. Nuevos planes activos ─────────────────────────────────────
-- Periodicidad: pendiente de confirmar. price_cents refleja el importe acordado; sin asumir mensual/anual.

INSERT INTO plans (
  plan_code, name, description,
  price_cents, currency, max_products, max_members,
  max_images_per_product,
  orders_included, variants_included, custom_domain_included,
  plan_visible_publicly,
  periodicity_note,
  allowed_roles, is_active, is_test
) VALUES
  (
    'wac-esencial',
    'Esencial',
    'Muestra hasta 50 productos y recibe consultas por WhatsApp.',
    2000, 'USD', 50, 1,
    5, false, false, false, true,
    'Periodicidad pendiente de confirmar.',
    ARRAY['owner'], true, false
  ),
  (
    'wac-ventas',
    'Ventas',
    'Tu cliente elige productos, cantidades y variantes, y te envía el pedido organizado por WhatsApp.',
    3500, 'USD', 200, 1,
    5, true, true, false, true,
    'Periodicidad pendiente de confirmar.',
    ARRAY['owner'], true, false
  ),
  (
    'wac-negocio',
    'Negocio',
    'Mayor capacidad, más accesos al panel y conexión de dominio propio incluida.',
    6000, 'USD', 500, 3,
    8, true, true, true, true,
    'Periodicidad pendiente de confirmar.',
    ARRAY['owner','attention','kitchen'], true, false
  ),
  (
    'wac-personalizado',
    'Personalizado',
    'Plan exclusivo para clientes existentes con acuerdo especial.',
    2000, 'USD', 100, 2,
    5, false, false, false,
    false,  -- NOT visible publicly
    'Periodicidad según acuerdo individual.',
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
      plan_visible_publicly   = EXCLUDED.plan_visible_publicly,
      periodicity_note        = EXCLUDED.periodicity_note,
      allowed_roles           = EXCLUDED.allowed_roles,
      is_active               = EXCLUDED.is_active;

-- ── 3. Desactivar planes intermedios reemplazados ────────────────
-- (esencial/profesional/premium — ninguno tiene suscripciones activas según inventario)
UPDATE plans
SET is_active = false
WHERE plan_code IN ('esencial','profesional','premium')
  AND is_test = false;

-- ── 4. Marcar el plan Particular sin código como personalizado-heredado ──
-- El plan "Particular US$20 · 100 productos" (sin plan_code) tiene suscripciones activas.
-- No se modifica su contenido; solo se etiqueta para identificación.
UPDATE plans
SET plan_code = 'wac-personalizado-legacy',
    plan_visible_publicly = false
WHERE name = 'Particular US$20 · 100 productos'
  AND plan_code IS NULL
  AND is_test = false;

-- ── 5. Marcar planes legacy como no públicamente visibles ────────
UPDATE plans
SET plan_visible_publicly = false
WHERE plan_code IN ('inicio','negocio','acompanado')
  AND is_test = false;

-- ── 6. Desactivar planes de test sin suscripciones ───────────────
UPDATE plans
SET is_active = false
WHERE is_test = true
  AND id NOT IN (SELECT DISTINCT plan_id FROM subscriptions WHERE status = 'active');

-- ── 7. Verificación informativa ──────────────────────────────────
-- SELECT plan_code, name, price_cents, max_products, is_active, plan_visible_publicly, orders_included
-- FROM plans WHERE is_test = false ORDER BY price_cents;
