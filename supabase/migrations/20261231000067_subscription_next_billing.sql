-- Migration 067: next_billing_at en subscriptions
--
-- Agrega campo estructurado para el próximo cobro del ciclo mensual.
-- Semánticamente distinto de ends_at:
--   · ends_at = terminación definitiva de la suscripción (NULL = vigencia indefinida).
--   · next_billing_at = cuándo vence el ciclo actual y se genera el próximo cobro.
-- Un negocio puede tener ends_at = NULL (suscripción sin fecha de expiración)
-- y next_billing_at = 2027-01-28 (cobra cada mes el día 28).

-- ── 1. Columna en subscriptions ──────────────────────────────────────────────

ALTER TABLE subscriptions
  ADD COLUMN IF NOT EXISTS next_billing_at timestamptz;

COMMENT ON COLUMN subscriptions.next_billing_at IS
  'Próxima fecha de cobro o renovación del ciclo mensual. '
  'Independiente de ends_at (terminación definitiva; NULL = vigencia indefinida). '
  'NULL cuando no aplica calendario de cobro fijo para esta suscripción.';

-- ── 2. get_plan_usage actualizado ─────────────────────────────────────────────
-- Añade subscription_next_billing_at al resultado.
-- Reemplaza la versión de migración 058.

CREATE OR REPLACE FUNCTION get_plan_usage(p_restaurant_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role   text;
  v_result jsonb;
BEGIN
  v_role := member_role(p_restaurant_id);
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'Sin acceso a este restaurante'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT jsonb_build_object(
    'product_count',                (SELECT COUNT(*)::int FROM products WHERE restaurant_id = p_restaurant_id AND is_published = true AND deleted_at IS NULL),
    'product_count_total',          (SELECT COUNT(*)::int FROM products WHERE restaurant_id = p_restaurant_id AND deleted_at IS NULL),
    'member_count',                 (SELECT COUNT(*)::int FROM restaurant_members WHERE restaurant_id = p_restaurant_id AND status = 'active'),
    'plan_code',                    p.plan_code,
    'plan_name',                    p.name,
    'max_products',                 p.max_products,
    'max_members',                  p.max_members,
    'max_images_per_product',       COALESCE(p.max_images_per_product, 5),
    'orders_included',              COALESCE(p.orders_included, false),
    'variants_included',            COALESCE(p.variants_included, false),
    'custom_domain_included',       COALESCE(p.custom_domain_included, false),
    'price_cents',                  p.price_cents,
    'currency',                     p.currency,
    'periodicity_note',             p.periodicity_note,
    'subscription_status',          s.status,
    'subscription_ends_at',         s.ends_at,
    'subscription_next_billing_at', s.next_billing_at
  )
  INTO v_result
  FROM subscriptions s
  JOIN plans p ON p.id = s.plan_id
  WHERE s.restaurant_id = p_restaurant_id
    AND s.status = 'active'
    AND (s.ends_at IS NULL OR s.ends_at > now())
  ORDER BY s.starts_at DESC
  LIMIT 1;

  IF v_result IS NULL THEN
    SELECT jsonb_build_object(
      'product_count',                (SELECT COUNT(*)::int FROM products WHERE restaurant_id = p_restaurant_id AND is_published = true AND deleted_at IS NULL),
      'product_count_total',          (SELECT COUNT(*)::int FROM products WHERE restaurant_id = p_restaurant_id AND deleted_at IS NULL),
      'member_count',                 (SELECT COUNT(*)::int FROM restaurant_members WHERE restaurant_id = p_restaurant_id AND status = 'active'),
      'plan_code',                    NULL,
      'plan_name',                    NULL,
      'max_products',                 NULL,
      'max_members',                  NULL,
      'max_images_per_product',       NULL,
      'orders_included',              false,
      'variants_included',            false,
      'custom_domain_included',       false,
      'price_cents',                  NULL,
      'currency',                     NULL,
      'periodicity_note',             NULL,
      'subscription_status',          NULL,
      'subscription_ends_at',         NULL,
      'subscription_next_billing_at', NULL
    ) INTO v_result;
  END IF;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION get_plan_usage(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION get_plan_usage(uuid) TO authenticated;
