-- Migration 059: añade sells_by_weight a restaurant_config
-- Indica si la tienda vende productos por peso (USD/kg).
-- Cuando es true, los productos sin variantes de peso configuradas
-- muestran "Consultar por WhatsApp" en lugar de "Agregar al carrito".

ALTER TABLE restaurant_config
  ADD COLUMN IF NOT EXISTS sells_by_weight boolean NOT NULL DEFAULT false;

-- El rol anon necesita leer esta columna para el catálogo público.
-- Sin este GRANT, PostgreSQL deniega la query completa → config = null.
GRANT SELECT (sells_by_weight) ON restaurant_config TO anon;
