-- checkout_mode — per-business checkout flow selector.
--
-- 'full'            (default) Backend order form + WhatsApp on confirmation page.
-- 'whatsapp_simple' Lightweight cart modal; order sent directly via WhatsApp message,
--                   no backend order record is created. Requires no account or form fields.
--
-- Only a single business uses 'whatsapp_simple' in the initial rollout (BADE ESSENCE).

ALTER TABLE restaurant_config
  ADD COLUMN IF NOT EXISTS checkout_mode text NOT NULL DEFAULT 'full'
  CONSTRAINT restaurant_config_checkout_mode_check
    CHECK (checkout_mode IN ('full', 'whatsapp_simple'));

COMMENT ON COLUMN restaurant_config.checkout_mode IS
  'Checkout flow: full (default backend form + WhatsApp on confirmation) or '
  'whatsapp_simple (direct WhatsApp message, no backend order)';

-- Grant read access to anon (catalog page needs to know the checkout mode
-- to render the correct cart UI). Without this grant the entire config query
-- fails for the anon role, causing all stores to fall back to the platform
-- default primary_color (#703BE6) instead of their own configured color.
-- Pattern follows migration 024 (orders_enabled), 046 (header_gradient), etc.
GRANT SELECT (checkout_mode) ON restaurant_config TO anon;

-- Activate for BADE ESSENCE
UPDATE restaurant_config
SET checkout_mode = 'whatsapp_simple'
WHERE restaurant_id = 'e4a480e7-7442-4882-8591-c6eae69ba615';
