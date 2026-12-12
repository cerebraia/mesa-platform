-- Migration 052: catalog_columns in restaurant_config
--
-- Añade catalog_columns (smallint) para controlar el número de columnas
-- del grid de productos en escritorio (>1100 px). Nulo = usa el default del
-- tema (4 columnas). Solo afecta la vista de escritorio; los breakpoints
-- de tablet y móvil conservan sus valores CSS fijos.
--
-- Consumido por: src/app/r/[slug]/page.tsx → CSS var --mc-grid-cols
-- CSS: src/app/globals.css → .mc-grid { grid-template-columns: repeat(var(--mc-grid-cols,4),1fr) }
--
-- Idempotente.

ALTER TABLE restaurant_config
  ADD COLUMN IF NOT EXISTS catalog_columns smallint;

-- El anon SELECT en restaurant_config usa column-level grants (migration 009).
-- Sin este GRANT, el catálogo público no puede leer el valor.
GRANT SELECT (catalog_columns) ON restaurant_config TO anon;
