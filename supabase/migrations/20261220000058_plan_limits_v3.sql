-- Migration 058: actualiza get_plan_usage para devolver max_images_per_product
-- y añade check_image_limit_on_upload para validar fotos por producto.

-- ── 1. get_plan_usage actualizado ─────────────────────────────────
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
    'product_count',              (SELECT COUNT(*)::int FROM products WHERE restaurant_id = p_restaurant_id AND is_published = true AND deleted_at IS NULL),
    'product_count_total',        (SELECT COUNT(*)::int FROM products WHERE restaurant_id = p_restaurant_id AND deleted_at IS NULL),
    'member_count',               (SELECT COUNT(*)::int FROM restaurant_members WHERE restaurant_id = p_restaurant_id AND status = 'active'),
    'plan_code',                  p.plan_code,
    'plan_name',                  p.name,
    'max_products',               p.max_products,
    'max_members',                p.max_members,
    'max_images_per_product',     COALESCE(p.max_images_per_product, 5),
    'orders_included',            COALESCE(p.orders_included, false),
    'variants_included',          COALESCE(p.variants_included, false),
    'custom_domain_included',     COALESCE(p.custom_domain_included, false),
    'price_cents',                p.price_cents,
    'currency',                   p.currency,
    'periodicity_note',           p.periodicity_note,
    'subscription_status',        s.status,
    'subscription_ends_at',       s.ends_at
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
      'product_count',              (SELECT COUNT(*)::int FROM products WHERE restaurant_id = p_restaurant_id AND is_published = true AND deleted_at IS NULL),
      'product_count_total',        (SELECT COUNT(*)::int FROM products WHERE restaurant_id = p_restaurant_id AND deleted_at IS NULL),
      'member_count',               (SELECT COUNT(*)::int FROM restaurant_members WHERE restaurant_id = p_restaurant_id AND status = 'active'),
      'plan_code',                  NULL,
      'plan_name',                  NULL,
      'max_products',               NULL,
      'max_members',                NULL,
      'max_images_per_product',     NULL,
      'orders_included',            false,
      'variants_included',          false,
      'custom_domain_included',     false,
      'price_cents',                NULL,
      'currency',                   NULL,
      'periodicity_note',           NULL,
      'subscription_status',        NULL,
      'subscription_ends_at',       NULL
    ) INTO v_result;
  END IF;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION get_plan_usage(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION get_plan_usage(uuid) TO authenticated;

-- ── 2. get_product_image_limit — devuelve el límite de fotos del plan vigente ──
CREATE OR REPLACE FUNCTION get_product_image_limit(p_restaurant_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_limit integer;
BEGIN
  SELECT COALESCE(p.max_images_per_product, 5) INTO v_limit
  FROM subscriptions s
  JOIN plans p ON p.id = s.plan_id
  WHERE s.restaurant_id = p_restaurant_id
    AND s.status = 'active'
    AND (s.ends_at IS NULL OR s.ends_at > now())
  ORDER BY s.starts_at DESC
  LIMIT 1;

  -- Sin suscripción: usar el límite mínimo (5 fotos — plan Esencial)
  RETURN COALESCE(v_limit, 5);
END;
$$;

REVOKE ALL ON FUNCTION get_product_image_limit(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION get_product_image_limit(uuid) TO authenticated;
