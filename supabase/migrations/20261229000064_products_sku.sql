-- Migration 064: products.sku — código comercial visible al cliente
--
-- Permite identificar artículos por código (ej. "ASI0116") en tarjetas, carrito
-- y mensaje de WhatsApp. Habilitado en búsqueda por texto junto al nombre.
--
-- Diseño:
--   · sku es un texto libre hasta 100 chars. No es UNIQUE: una tienda puede
--     tener el mismo código en dos presentaciones (ej. ARO2641 azul y rojo).
--   · anon puede leerlo para mostrarlo en el catálogo público.
--   · La columna es nullable — no obliga a tiendas existentes a asignarlo.
--
-- Idempotente: ADD COLUMN IF NOT EXISTS.

ALTER TABLE products
  ADD COLUMN IF NOT EXISTS sku text
  CHECK (sku IS NULL OR char_length(sku) <= 100);

COMMENT ON COLUMN products.sku IS
  'Código comercial visible al cliente (ej. "ASI0116"). '
  'No es un identificador de base de datos — puede repetirse en variantes del mismo artículo. '
  'Los importadores lo derivan de la columna "Código" del Excel fuente.';

-- Grant anon para que el catálogo público lo reciba.
-- Sin este grant la query anon (migration 009, column-level) falla para todos.
GRANT SELECT (sku) ON products TO anon;

-- Index para búsqueda por código (ilike '%ASI0116%')
CREATE INDEX IF NOT EXISTS products_sku_idx ON products (restaurant_id, sku)
  WHERE sku IS NOT NULL;
