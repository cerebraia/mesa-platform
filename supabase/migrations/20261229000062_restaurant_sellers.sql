-- Migration 062: restaurant_sellers
--
-- Tabla de vendedores de WhatsApp por tienda.
-- Permite que un catálogo whatsapp_simple dirija el pedido a uno de varios
-- vendedores en lugar de un único número en restaurant_config.whatsapp.
--
-- Diseño:
--   · UNIQUE (id, restaurant_id) permite FK compuesta desde tablas hijo (si fuera necesario).
--   · is_active filtra el RLS de anon para no exponer vendedores dados de baja.
--   · position controla el orden de presentación al comprador.
--   · El teléfono se guarda en formato E.164 sin el prefijo "+": "584243268192".
--
-- Compatibilidad con tiendas existentes:
--   · Las tiendas sin filas en esta tabla siguen usando config.whatsapp (unchanged).
--   · No hay columna ni constraint que fuerce a las tiendas actuales a migrar.
--
-- Idempotente: ADD COLUMN IF NOT EXISTS no aplica, es CREATE TABLE IF NOT EXISTS.

CREATE TABLE IF NOT EXISTS restaurant_sellers (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid        NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  name          text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  whatsapp      text        NOT NULL CHECK (char_length(whatsapp) BETWEEN 7 AND 20),
  is_active     boolean     NOT NULL DEFAULT true,
  position      integer     NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now(),

  UNIQUE (id, restaurant_id)
);

CREATE INDEX IF NOT EXISTS restaurant_sellers_restaurant_idx
  ON restaurant_sellers (restaurant_id);

CREATE INDEX IF NOT EXISTS restaurant_sellers_active_idx
  ON restaurant_sellers (restaurant_id)
  WHERE is_active = true;

-- ── RLS ─────────────────────────────────────────────────────────────
-- anon puede leer vendedores activos de restaurantes activos.
-- authenticated puede leer/escribir vendedores de sus propios restaurantes.

ALTER TABLE restaurant_sellers ENABLE ROW LEVEL SECURITY;

CREATE POLICY "sellers_anon_select" ON restaurant_sellers
  FOR SELECT TO anon
  USING (
    is_active = true
    AND EXISTS (
      SELECT 1 FROM restaurants r
      WHERE r.id = restaurant_sellers.restaurant_id
        AND r.status = 'active'
    )
  );

CREATE POLICY "sellers_authenticated" ON restaurant_sellers
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM restaurant_members rm
      WHERE rm.restaurant_id = restaurant_sellers.restaurant_id
        AND rm.user_id = auth.uid()
        AND rm.status = 'active'
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM restaurant_members rm
      WHERE rm.restaurant_id = restaurant_sellers.restaurant_id
        AND rm.user_id = auth.uid()
        AND rm.status = 'active'
    )
  );

-- ── Column-level grants (anon) ───────────────────────────────────────
-- Solo exponer los campos necesarios para el checkout público.
-- whatsapp se expone porque el cliente selecciona el destino en el navegador.
-- (El servidor valida el destino contra vendedores activos si hubiera un
-- endpoint server-side; en checkout_mode=whatsapp_simple la construcción
-- de la URL ocurre en el cliente, igual que config.whatsapp.)

GRANT SELECT (id, restaurant_id, name, whatsapp, position)
  ON restaurant_sellers TO anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON restaurant_sellers TO authenticated;
