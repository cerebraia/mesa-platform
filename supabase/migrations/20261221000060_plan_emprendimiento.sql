-- Migration 060: Plan Emprendimiento
-- USD 10 · 30 productos activos y borradores · 1 miembro.
-- Fotos y variantes no consumen cupos adicionales.
-- Incluye carrito y pedido por WhatsApp.
-- Idempotente: re-ejecutar no duplica ni cambia suscripciones.

INSERT INTO plans (
  plan_code, name, description,
  price_cents, currency, max_products, max_members,
  max_images_per_product,
  orders_included, variants_included, custom_domain_included,
  plan_visible_publicly,
  periodicity_note,
  allowed_roles, is_active, is_test
) VALUES (
  'wac-emprendimiento',
  'Emprendimiento',
  'Hasta 30 productos, carrito y pedido organizado por WhatsApp. Ideal para emprendimientos en etapa inicial.',
  1000, 'USD', 30, 1,
  5, true, true, false, true,
  'Periodicidad pendiente de confirmar.',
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

-- Verificación informativa:
-- SELECT plan_code, name, price_cents, max_products, is_active, orders_included
-- FROM plans WHERE plan_code = 'wac-emprendimiento';
