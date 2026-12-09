-- migration 046: header_gradient column in restaurant_config
-- Allows storing a full CSS gradient string per restaurant.
-- NULL = use the auto-generated gradient from primary_color (existing behaviour).
ALTER TABLE restaurant_config
  ADD COLUMN IF NOT EXISTS header_gradient text;

-- Extend the existing anon column-level grant (matches migration 012 pattern).
GRANT SELECT (header_gradient) ON TABLE restaurant_config TO anon;
