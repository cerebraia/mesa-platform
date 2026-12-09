-- migration 051: new commercial plans (Esencial $20/100, Profesional $30/200, Premium $50/400)
-- ─────────────────────────────────────────────────────────────────────────────────────────────
-- Strategy:
--   • INSERT three new plans with plan_code = 'esencial' | 'profesional' | 'premium'.
--   • SET is_active = false on legacy plans (inicio, negocio, acompanado).
--     They are NOT deleted; existing subscriptions referencing them remain valid.
--   • Idempotent: wrapped in DO blocks; re-running does not duplicate rows.
-- ─────────────────────────────────────────────────────────────────────────────────────────────

-- 1. Insert new plans (idempotent via ON CONFLICT DO NOTHING on plan_code)
ALTER TABLE plans ADD COLUMN IF NOT EXISTS plan_code text;
CREATE UNIQUE INDEX IF NOT EXISTS plans_plan_code_unique ON plans (plan_code) WHERE plan_code IS NOT NULL;

INSERT INTO plans (name, plan_code, price_cents, currency, max_products, max_members, is_active, is_test, allowed_roles)
VALUES
  ('Esencial',    'esencial',    2000, 'USD', 100, 1,  true, false, ARRAY['owner']),
  ('Profesional', 'profesional', 3000, 'USD', 200, 5,  true, false, ARRAY['owner','attention','kitchen']),
  ('Premium',     'premium',     5000, 'USD', 400, 10, true, false, ARRAY['owner','attention','kitchen'])
ON CONFLICT (plan_code) DO UPDATE
  SET price_cents  = EXCLUDED.price_cents,
      max_products = EXCLUDED.max_products,
      max_members  = EXCLUDED.max_members,
      is_active    = EXCLUDED.is_active,
      currency     = EXCLUDED.currency,
      allowed_roles = EXCLUDED.allowed_roles;

-- 2. Deactivate legacy plans — they stay in DB for existing subscriptions
UPDATE plans
SET    is_active = false
WHERE  plan_code IN ('inicio', 'negocio', 'acompanado')
  AND  is_test   = false;

-- 3. Verification query (informational)
-- SELECT plan_code, name, price_cents, max_products, is_active
-- FROM   plans
-- WHERE  is_test = false
-- ORDER  BY price_cents;
