-- Migration 054: catalog_sessions
--
-- Almacena sesiones de preparación del "Creador de catálogos".
-- Una sesión NO crea restaurante público hasta que el administrador
-- ejecuta explícitamente la acción de publicación (fase 3).
--
-- Ciclo de vida:
--   draft     → datos iniciales guardados, fotos en proceso
--   images_ok → todas las fotos procesadas y registradas
--   ready     → ficha revisada, lista para crear catálogo (fase 3)
--   published → catálogo creado (restaurant_id enlazado)
--   archived  → abandonada o descartada
--
-- Aislamiento: solo los platform_admins pueden leer/escribir.
-- Las fotos originales van a un bucket privado (catalog-originals).
-- Las fotos procesadas se almacenan en un path temporal hasta vincularse.

CREATE TABLE catalog_sessions (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  created_by      uuid        NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  status          text        NOT NULL DEFAULT 'draft'
                              CHECK (status IN ('draft','images_ok','ready','published','archived')),

  -- Datos del cliente (paso 1)
  shop_name       text,
  slug_candidate  text,
  owner_email     text,
  whatsapp        text,
  instagram_url   text,
  city            text,
  address         text,
  delivery_notes  text,
  primary_color   text,
  secondary_color text,
  bg_color        text,
  currency        text        NOT NULL DEFAULT 'USD',
  timezone        text        NOT NULL DEFAULT 'America/Caracas',
  plan_id         uuid        REFERENCES plans(id),

  -- Fotos y contexto (paso 2)
  -- Array JSON de {id, orig_path, proc_path, orig_bucket, proc_bucket,
  --               filename, size_bytes, dimensions, status, error, position}
  images          jsonb       NOT NULL DEFAULT '[]'::jsonb,
  client_brief    text,         -- texto pegado del cliente
  style_notes     text,         -- instrucciones de estilo para descripciones

  -- Resultado de la publicación (fase 3)
  restaurant_id   uuid        REFERENCES restaurants(id),

  -- Auditoría
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- Solo platform_admins acceden (verificado en server actions; no exponemos a anon).
-- RLS off — el acceso se controla en la capa de servidor con requireAdmin().
ALTER TABLE catalog_sessions DISABLE ROW LEVEL SECURITY;

-- Index para listar sesiones por creador.
CREATE INDEX catalog_sessions_created_by_idx ON catalog_sessions (created_by, created_at DESC);
CREATE INDEX catalog_sessions_status_idx     ON catalog_sessions (status)
  WHERE status NOT IN ('published', 'archived');

-- Trigger updated_at automático.
CREATE OR REPLACE FUNCTION set_catalog_session_updated_at()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_catalog_session_updated_at
  BEFORE UPDATE ON catalog_sessions
  FOR EACH ROW EXECUTE FUNCTION set_catalog_session_updated_at();
