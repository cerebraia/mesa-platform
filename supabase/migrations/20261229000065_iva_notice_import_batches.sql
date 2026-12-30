-- Migration 065: restaurant_config.iva_notice + tabla catalog_import_batches
--
-- iva_notice: texto libre por tienda para mostrar inmediatamente al abrir el catálogo.
-- Caso inicial: "Estos precios no incluyen IVA" para BARUJ HASHEN YESHUA, C.A.
-- No afecta tiendas sin el campo (NULL = sin aviso).
--
-- catalog_import_batches: historial de importaciones masivas desde Excel.
-- Guarda usuario, fecha, archivo, modo, resumen y errores para auditoría
-- y recuperación ante fallos parciales.
--
-- Idempotente: ADD COLUMN IF NOT EXISTS, CREATE TABLE IF NOT EXISTS.

-- ── 1. iva_notice en restaurant_config ───────────────────────────────────────

ALTER TABLE restaurant_config
  ADD COLUMN IF NOT EXISTS iva_notice text
  CHECK (iva_notice IS NULL OR char_length(iva_notice) <= 300);

COMMENT ON COLUMN restaurant_config.iva_notice IS
  'Aviso fiscal breve que se muestra inmediatamente al abrir el catálogo '
  '(ej. "Estos precios no incluyen IVA"). NULL = sin aviso. '
  'Configurado por tienda; no impone impuestos calculados ni tasas.';

-- Grant anon: el catálogo público necesita leerlo para renderizarlo.
GRANT SELECT (iva_notice) ON restaurant_config TO anon;

-- ── 2. catalog_import_batches ─────────────────────────────────────────────────
-- Almacena cada lote de importación masiva.
-- mode 'partial'  = actualizar/crear solo las filas del archivo.
-- mode 'complete' = además marcar como no_disponibles los ausentes.

CREATE TABLE IF NOT EXISTS catalog_import_batches (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid        NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  created_by    uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
  filename      text        NOT NULL CHECK (char_length(filename) BETWEEN 1 AND 500),
  mode          text        NOT NULL DEFAULT 'partial'
                            CHECK (mode IN ('partial', 'complete')),
  status        text        NOT NULL DEFAULT 'pending'
                            CHECK (status IN ('pending', 'previewing', 'preview_ready',
                                             'applying', 'done', 'failed', 'cancelled')),
  -- Resumen de la importación (counts y listas de cambios)
  summary       jsonb,
  -- Errores detallados descargables
  error_log     jsonb,
  -- Momento en que se completó (done) o falló
  applied_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS catalog_import_batches_restaurant_idx
  ON catalog_import_batches (restaurant_id, created_at DESC);

-- RLS: solo miembros autenticados del restaurant
ALTER TABLE catalog_import_batches ENABLE ROW LEVEL SECURITY;

CREATE POLICY "import_batches_member" ON catalog_import_batches
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM restaurant_members rm
      WHERE rm.restaurant_id = catalog_import_batches.restaurant_id
        AND rm.user_id = auth.uid()
        AND rm.status = 'active'
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM restaurant_members rm
      WHERE rm.restaurant_id = catalog_import_batches.restaurant_id
        AND rm.user_id = auth.uid()
        AND rm.status = 'active'
    )
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON catalog_import_batches TO authenticated;

-- Trigger updated_at
CREATE OR REPLACE TRIGGER catalog_import_batches_updated_at
  BEFORE UPDATE ON catalog_import_batches
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
