-- Migration 047: show_prices per-business flag
-- Controls whether the public catalog exposes price data to the browser.
-- DEFAULT true preserves current behaviour for all existing businesses.
-- When false, the server component strips price fields before serialising
-- props into the RSC payload so no monetary values reach the client.

ALTER TABLE restaurant_config
  ADD COLUMN IF NOT EXISTS show_prices boolean NOT NULL DEFAULT true;

-- Expose the flag to anon so the server component can read it without
-- a service-role call. No monetary data is exposed by this grant.
GRANT SELECT (show_prices) ON restaurant_config TO anon;

COMMENT ON COLUMN restaurant_config.show_prices IS
  'When false, the public catalog hides all prices and shows WhatsApp inquiry CTAs instead.
   Prices are retained in the database for admin use; only the public rendering is affected.';
