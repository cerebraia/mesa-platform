-- Migration 063: products — columnas de lista de precios alternativa
--
-- Añade soporte para una segunda lista de precios por producto.
-- Caso de uso inicial: BARUJ HASHEN YESHUA, C.A. — lista USD ("PRECIO ESPECIAL")
-- y lista EUR ("PRECIO €"), ambas tomadas directamente del Excel del cliente.
--
-- Columnas añadidas:
--   · alt_price_cents     — precio en la lista alternativa (centavos enteros).
--                           NULL = producto sin precio en esta lista → "Consultar".
--   · alt_price_currency  — código ISO de la moneda de la lista alternativa ("EUR").
--                           NULL cuando no hay lista alternativa.
--   · price_original      — valor decimal exacto del precio principal como texto
--                           ("0.44") para trazabilidad y display de alta precisión.
--   · alt_price_original  — valor decimal exacto del precio alternativo ("2.125").
--
-- Política de cálculo:
--   Los centavos se calculan multiplicando price_original × 100 y redondeando
--   cada línea de pedido por separado. price_original se conserva como fuente de
--   verdad para evitar discrepancias acumuladas. Ver integracion/cart-core.js del
--   paquete Baruj para la lógica de referencia documentada y probada.
--
-- Compatibilidad con tiendas existentes:
--   · Todos los valores son NULL por defecto → sin efecto en tiendas actuales.
--   · La UI solo muestra el selector de lista cuando sellers.length > 0.
--   · El campo alt_price_cents=NULL en modo EUR se muestra como "Consultar" y
--     bloquea el envío mientras el artículo esté en el carrito.
--
-- Idempotente: ADD COLUMN IF NOT EXISTS.

ALTER TABLE products
  ADD COLUMN IF NOT EXISTS alt_price_cents     integer
    CHECK (alt_price_cents IS NULL OR alt_price_cents >= 0),
  ADD COLUMN IF NOT EXISTS alt_price_currency  text
    CHECK (alt_price_currency IS NULL OR char_length(alt_price_currency) <= 10),
  ADD COLUMN IF NOT EXISTS price_original      text
    CHECK (price_original IS NULL OR char_length(price_original) <= 50),
  ADD COLUMN IF NOT EXISTS alt_price_original  text
    CHECK (alt_price_original IS NULL OR char_length(alt_price_original) <= 50);

-- ── Grants para anon ─────────────────────────────────────────────────
-- Sin estos grants la query anon falla para todas las tiendas (patrón migration 009).
-- price_original y alt_price_original son decimales del Excel sin datos comerciales
-- sensibles; alt_price_cents y alt_price_currency son análogos a base_price_cents.

GRANT SELECT (alt_price_cents, alt_price_currency, price_original, alt_price_original)
  ON products TO anon;

COMMENT ON COLUMN products.alt_price_cents IS
  'Precio en la lista alternativa (ej. EUR). NULL = "Consultar" en ese modo.';
COMMENT ON COLUMN products.alt_price_currency IS
  'Código ISO de la moneda de la lista alternativa (ej. "EUR"). NULL si no hay.';
COMMENT ON COLUMN products.price_original IS
  'Valor decimal original del precio principal para trazabilidad (ej. "0.44"). NULL si no informado.';
COMMENT ON COLUMN products.alt_price_original IS
  'Valor decimal original del precio alternativo para trazabilidad (ej. "2.125"). NULL si no informado.';
