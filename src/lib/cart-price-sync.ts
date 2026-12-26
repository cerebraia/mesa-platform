/**
 * cart-price-sync.ts — Sincronización de precios del carrito (modo whatsapp_simple).
 *
 * Las funciones son puras (sin I/O, sin React) para ser testeables independientemente.
 *
 * Flujo:
 *   1. Al restaurar localStorage: buildProductPriceMap(categories) + syncCartWithPriceMap.
 *   2. Al abrir el carrito: fetchPriceMapFromApi + syncCartWithPriceMap.
 *   Si los datos del servidor no están disponibles, el error sube al llamador;
 *   nunca se envían precios obsoletos silenciosamente.
 *
 * Productos por peso (TPE):
 *   variantId === null + variantName parseable a kg → precio = basePriceCents × kg.
 */

import type { CartEntry, PublicCategory } from "@/lib/catalog-types";

// ── Tipos exportados ─────────────────────────────────────────────────────────

export interface ProductPriceEntry {
  basePriceCents:  number;
  promoPriceCents: number | null;
  /** variantId → price_cents. Vacío en productos sin variantes de BD. */
  variants: Map<string, number>;
}

/** productId → entry. Solo contiene productos actualmente publicados. */
export type ProductPriceMap = Map<string, ProductPriceEntry>;

export interface PriceChange {
  productId:     string;
  productName:   string;
  variantName:   string | null;
  oldPriceCents: number;
  newPriceCents: number;
}

export interface CartSyncResult {
  /** Carrito con unitPriceCents actualizados (incluso para items unavailable). */
  cart:        CartEntry[];
  /** Items cuyo precio cambió; cart ya incluye el precio nuevo. */
  changed:     PriceChange[];
  /** Items cuyo producto o variante ya no está disponible. No se eliminan. */
  unavailable: CartEntry[];
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Parsea "1 kg", "1,5 kg", "0.5 kg" → número; null si no es variante de peso.
 * Exportado para uso en public-menu-client y en tests.
 */
export function extractWeightKg(variantName: string | null): number | null {
  if (!variantName) return null;
  const m = variantName.match(/^([\d,]+)\s*kg/i);
  if (!m) return null;
  return parseFloat(m[1].replace(",", "."));
}

// ── Construcción del mapa desde datos de página ──────────────────────────────

/**
 * Construye un ProductPriceMap a partir de las categorías ya cargadas (SSR/hydration).
 * Solo contiene los productos publicados que el anon query devolvió.
 */
export function buildProductPriceMap(categories: PublicCategory[]): ProductPriceMap {
  const map: ProductPriceMap = new Map();
  for (const cat of categories) {
    for (const p of cat.products) {
      const variants = new Map<string, number>();
      for (const v of p.product_variants) {
        variants.set(v.id, v.price_cents);
      }
      map.set(p.id, {
        basePriceCents:  p.base_price_cents,
        promoPriceCents: p.promo_price_cents ?? null,
        variants,
      });
    }
  }
  return map;
}

// ── Sincronización ───────────────────────────────────────────────────────────

/**
 * Sincroniza el carrito contra un ProductPriceMap.
 *
 * Reglas:
 *   - Producto no encontrado en el mapa → unavailable (fue despublicado).
 *   - Variante (variantId ≠ null) no encontrada en el mapa → unavailable.
 *   - Item de peso (variantId null, variantName parseable a kg) → precio = base × kg.
 *   - Item sin variante ni peso → precio = promo ?? base.
 *   - Precio distinto al almacenado → PriceChange; cart actualizado.
 *   - Items unavailable se mantienen en cart (el comprador los ve y los puede eliminar).
 */
export function syncCartWithPriceMap(
  cart:   CartEntry[],
  map:    ProductPriceMap,
): CartSyncResult {
  const updatedCart: CartEntry[] = [];
  const changed:     PriceChange[] = [];
  const unavailable: CartEntry[] = [];

  for (const item of cart) {
    const entry = map.get(item.productId);

    if (!entry) {
      // Producto despublicado o eliminado
      unavailable.push(item);
      updatedCart.push(item);
      continue;
    }

    const weightKg = extractWeightKg(item.variantName);
    let newPriceCents: number;

    if (item.variantId !== null) {
      const variantPrice = entry.variants.get(item.variantId);
      if (variantPrice === undefined) {
        // Variante eliminada o no disponible
        unavailable.push(item);
        updatedCart.push(item);
        continue;
      }
      newPriceCents = variantPrice;
    } else if (weightKg !== null) {
      // Producto de peso (TPE y similares): recomputa desde precio/kg
      newPriceCents = Math.round(entry.basePriceCents * weightKg);
    } else {
      // Sin variante, sin peso: precio promocional o base
      newPriceCents = entry.promoPriceCents ?? entry.basePriceCents;
    }

    if (newPriceCents !== item.unitPriceCents) {
      changed.push({
        productId:     item.productId,
        productName:   item.productName,
        variantName:   item.variantName,
        oldPriceCents: item.unitPriceCents,
        newPriceCents,
      });
      updatedCart.push({ ...item, unitPriceCents: newPriceCents });
    } else {
      updatedCart.push(item);
    }
  }

  return { cart: updatedCart, changed, unavailable };
}

// ── Fetch desde la API ───────────────────────────────────────────────────────

/**
 * Obtiene precios actuales desde Supabase REST API usando la clave anon (publishable).
 * Acotado a restaurantId para garantizar aislamiento entre tiendas.
 *
 * Lanza un error si la red falla o la respuesta no es 2xx; el llamador decide
 * si mostrar error o continuar con datos de página.
 */
export async function fetchPriceMapFromApi(
  supabaseUrl:    string,
  publishableKey: string,
  restaurantId:   string,
  productIds:     string[],
): Promise<ProductPriceMap> {
  if (productIds.length === 0) return new Map();

  const headers: Record<string, string> = {
    apikey:        publishableKey,
    Authorization: `Bearer ${publishableKey}`,
  };

  const idList = productIds.join(",");

  const [pRes, vRes] = await Promise.all([
    fetch(
      `${supabaseUrl}/rest/v1/products` +
      `?select=id,base_price_cents,promo_price_cents` +
      `&restaurant_id=eq.${restaurantId}` +
      `&id=in.(${idList})`,
      { headers },
    ),
    fetch(
      `${supabaseUrl}/rest/v1/product_variants` +
      `?select=id,product_id,price_cents` +
      `&restaurant_id=eq.${restaurantId}` +
      `&product_id=in.(${idList})`,
      { headers },
    ),
  ]);

  if (!pRes.ok) throw new Error(`products: HTTP ${pRes.status}`);
  if (!vRes.ok) throw new Error(`variants: HTTP ${vRes.status}`);

  type PRow = { id: string; base_price_cents: number; promo_price_cents: number | null };
  type VRow = { id: string; product_id: string; price_cents: number };

  const [pRows, vRows] = await Promise.all([
    pRes.json() as Promise<PRow[]>,
    vRes.json() as Promise<VRow[]>,
  ]);

  const map: ProductPriceMap = new Map();
  for (const p of pRows) {
    map.set(p.id, {
      basePriceCents:  p.base_price_cents,
      promoPriceCents: p.promo_price_cents,
      variants:        new Map(),
    });
  }
  for (const v of vRows) {
    map.get(v.product_id)?.variants.set(v.id, v.price_cents);
  }
  return map;
}
