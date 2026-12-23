-- Migration 061: Per-business weight and delivery configuration
--
-- Adds three columns to restaurant_config so weight-based stores can configure
-- their own text and cutoff rules. This prevents TPE-specific wording from
-- appearing in future stores that also use sells_by_weight=true.
--
--   weight_rules_note     — text for the "Compra por peso" info block.
--                           NULL = block hidden (default for all stores).
--   delivery_schedule_note — text for the "Delivery por rutas" info block.
--                           NULL = block hidden.
--   delivery_cutoff_hour  — SMALLINT (0–23): hour at which the same-day
--                           route cutoff occurs (Caracas time).
--                           NULL = no cutoff logic applied.
--
-- AGENTS.md rule: every new column read by the anon SELECT must have
-- GRANT SELECT on restaurant_config TO anon in the same migration.

ALTER TABLE restaurant_config
  ADD COLUMN IF NOT EXISTS weight_rules_note      text,
  ADD COLUMN IF NOT EXISTS delivery_schedule_note text,
  ADD COLUMN IF NOT EXISTS delivery_cutoff_hour   smallint
    CONSTRAINT delivery_cutoff_hour_range CHECK (
      delivery_cutoff_hour IS NULL OR
      (delivery_cutoff_hour >= 0 AND delivery_cutoff_hour <= 23)
    );

GRANT SELECT (weight_rules_note)      ON restaurant_config TO anon;
GRANT SELECT (delivery_schedule_note) ON restaurant_config TO anon;
GRANT SELECT (delivery_cutoff_hour)   ON restaurant_config TO anon;

-- Populate Tu Pescado Expresso with its specific configuration.
UPDATE restaurant_config
SET
  weight_rules_note =
    'La marisquería se pide desde 500 g, en incrementos de 500 g; '
    'los filetes vienen empacados al vacío de 1 kg; '
    'y los pescados y ruedas se piden desde 1 kg, en incrementos de 500 g.',
  delivery_schedule_note =
    'Haz tu pedido el día anterior o el mismo día antes de las 9:00 a. m. '
    'Las rutas comienzan a salir aproximadamente a las 9:00 a. m. '
    'El delivery se realiza por zonas y no es un viaje directo o inmediato.',
  delivery_cutoff_hour = 9
WHERE restaurant_id = '6e931f64-6545-4772-9b19-504eef3d10fa';

-- Verification query (informative):
-- SELECT restaurant_id, weight_rules_note IS NOT NULL AS has_weight_note,
--        delivery_cutoff_hour
-- FROM restaurant_config
-- WHERE sells_by_weight = true;
