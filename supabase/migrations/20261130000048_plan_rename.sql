-- Migration 048: Rename plans and update inicio tier
--
-- Changes:
--   · inicio    → "Wacatalog Esencial"  price_cents 0→999   max_products 20→50
--   · negocio   → "Wacatalog Negocio"   unchanged (2999¢, 200 prods)
--   · acompanado→ "Wacatalog Pro"       unchanged (5999¢, 400 prods)
--
-- Keeps plan_code values intact so existing subscriptions (FK plan_id)
-- continue to point to the correct plan without data migration.
--
-- Impact on active subscriptions (2026-11-30):
--   · bade-essence, prueba-barbara (inicio): product limit 20→50 (increase, no data loss)
--   · danash-shop, goxo-valencia (negocio): no change
--   · sexsiteccs (acompanado/Pro): name change only, 400-product limit preserved
--
-- Idempotent: ON CONFLICT (plan_code) DO UPDATE.

INSERT INTO plans (
  plan_code, name, description,
  price_cents, currency, max_products, max_members,
  is_active
) VALUES
  (
    'inicio',
    'Wacatalog Esencial',
    'Catálogo configurado y cargado, hasta 50 productos, con mantenimiento y soporte incluidos.',
    999, 'USD', 50, 1, true
  ),
  (
    'negocio',
    'Wacatalog Negocio',
    'Mayor capacidad para tu catálogo, hasta 200 productos, con mantenimiento y soporte incluidos.',
    2999, 'USD', 200, 5, true
  ),
  (
    'acompanado',
    'Wacatalog Pro',
    'El mayor catálogo de la plataforma, hasta 400 productos, con mantenimiento y soporte incluidos.',
    5999, 'USD', 400, 10, true
  )
ON CONFLICT (plan_code) DO UPDATE SET
  name         = EXCLUDED.name,
  description  = EXCLUDED.description,
  price_cents  = EXCLUDED.price_cents,
  max_products = EXCLUDED.max_products,
  max_members  = EXCLUDED.max_members,
  is_active    = EXCLUDED.is_active;

DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT plan_code, name, price_cents, max_products
           FROM plans WHERE plan_code IN ('inicio','negocio','acompanado')
           ORDER BY price_cents
  LOOP
    RAISE NOTICE 'Plan %: name=%, price_cents=%, max_products=%',
      r.plan_code, r.name, r.price_cents, r.max_products;
  END LOOP;
END $$;
