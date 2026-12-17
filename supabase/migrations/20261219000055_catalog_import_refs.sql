-- Migration 055: catalog_import_refs
--
-- Tabla de correspondencias entre referencias externas (SKU/lote) y productos.
-- Reemplaza la convención de embeber "[Referencia interna: X]" en la descripción,
-- que era editable y visible al cliente.
--
-- Garantías:
--   · UNIQUE (restaurant_id, source_ref) — un SKU no puede apuntar a dos productos.
--   · ON DELETE CASCADE — si se elimina el producto, se limpia la referencia.
--   · Sin RLS: acceso controlado por server actions (platform_admin).
--
-- Uso:
--   source_ref  = identificador del lote, ej. "SEX-LOV-009"
--   batch_key   = clave del lote, ej. "lovense-2026-12"
--   product_id  = UUID del producto en la tabla products

CREATE TABLE catalog_import_refs (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid        NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  product_id    uuid        NOT NULL REFERENCES products(id)    ON DELETE CASCADE,
  source_ref    text        NOT NULL,   -- e.g. "SEX-LOV-009"
  batch_key     text,                   -- e.g. "lovense-2026-12"
  created_at    timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT catalog_import_refs_unique_ref
    UNIQUE (restaurant_id, source_ref)
);

CREATE INDEX catalog_import_refs_product_idx ON catalog_import_refs (product_id);
CREATE INDEX catalog_import_refs_batch_idx   ON catalog_import_refs (restaurant_id, batch_key);

-- Sin RLS — acceso solo desde server actions con service role key.
ALTER TABLE catalog_import_refs DISABLE ROW LEVEL SECURITY;
