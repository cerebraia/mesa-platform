/**
 * Tests for cart-price-sync logic — price synchronization for whatsapp_simple carts.
 *
 * Following the project pattern (see tpe-weight.test.ts): pure functions are
 * re-implemented inline to avoid @/ path-alias resolution issues under
 * node --experimental-strip-types. Source-code assertions cover the integration.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const CLIENT = resolve(import.meta.dirname ?? "", "../src/app/r/[slug]/public-menu-client.tsx");
const src = readFileSync(CLIENT, "utf8");

// ── Helpers reimplementados (misma lógica que cart-price-sync.ts) ─────────────

function extractWeightKg(variantName: string | null): number | null {
  if (!variantName) return null;
  const m = variantName.match(/^([\d,]+)\s*kg/i);
  if (!m) return null;
  return parseFloat(m[1].replace(",", "."));
}

interface PriceEntry {
  basePriceCents:  number;
  promoPriceCents: number | null;
  variants:        Map<string, number>; // variantId → price_cents
}

interface CartItem {
  key:            string;
  productId:      string;
  productName:    string;
  variantId:      string | null;
  variantName:    string | null;
  options:        unknown[];
  quantity:       number;
  unitPriceCents: number;
}

interface PriceChange {
  productId:     string;
  productName:   string;
  variantName:   string | null;
  oldPriceCents: number;
  newPriceCents: number;
}

interface SyncResult {
  cart:        CartItem[];
  changed:     PriceChange[];
  unavailable: CartItem[];
}

function syncCartWithPriceMap(
  cart: CartItem[],
  map:  Map<string, PriceEntry>,
): SyncResult {
  const updatedCart: CartItem[]    = [];
  const changed:     PriceChange[] = [];
  const unavailable: CartItem[]    = [];

  for (const item of cart) {
    const entry = map.get(item.productId);
    if (!entry) {
      unavailable.push(item);
      updatedCart.push(item);
      continue;
    }

    const weightKg = extractWeightKg(item.variantName);
    let newPriceCents: number;

    if (item.variantId !== null) {
      const vp = entry.variants.get(item.variantId);
      if (vp === undefined) {
        unavailable.push(item);
        updatedCart.push(item);
        continue;
      }
      newPriceCents = vp;
    } else if (weightKg !== null) {
      newPriceCents = Math.round(entry.basePriceCents * weightKg);
    } else {
      newPriceCents = entry.promoPriceCents ?? entry.basePriceCents;
    }

    if (newPriceCents !== item.unitPriceCents) {
      changed.push({ productId: item.productId, productName: item.productName,
        variantName: item.variantName, oldPriceCents: item.unitPriceCents, newPriceCents });
      updatedCart.push({ ...item, unitPriceCents: newPriceCents });
    } else {
      updatedCart.push(item);
    }
  }
  return { cart: updatedCart, changed, unavailable };
}

// ── Helpers de test ───────────────────────────────────────────────────────────

function item(productId: string, overrides: Partial<CartItem> = {}): CartItem {
  return {
    key:            productId + ":::",
    productId,
    productName:    overrides.productName    ?? "Producto",
    variantId:      overrides.variantId      ?? null,
    variantName:    overrides.variantName    ?? null,
    options:        [],
    quantity:       overrides.quantity       ?? 1,
    unitPriceCents: overrides.unitPriceCents ?? 100,
  };
}

function priceMap(
  entries: Array<{ id: string; base: number; promo?: number; variants?: [string, number][] }>,
): Map<string, PriceEntry> {
  const m = new Map<string, PriceEntry>();
  for (const e of entries) {
    const vs = new Map<string, number>(e.variants ?? []);
    m.set(e.id, { basePriceCents: e.base, promoPriceCents: e.promo ?? null, variants: vs });
  }
  return m;
}

// ── 1. extractWeightKg ────────────────────────────────────────────────────────

test("extractWeightKg: '1 kg' → 1", () => assert.equal(extractWeightKg("1 kg"), 1));
test("extractWeightKg: '1,5 kg' → 1.5", () => assert.equal(extractWeightKg("1,5 kg"), 1.5));
test("extractWeightKg: '0,5 kg' → 0.5 (coma española)", () => assert.equal(extractWeightKg("0,5 kg"), 0.5));
test("extractWeightKg: '2 kg (4 paquetes)' → 2", () => assert.equal(extractWeightKg("2 kg (4 paquetes)"), 2));
test("extractWeightKg: '50 g' → null", () => assert.equal(extractWeightKg("50 g"), null));
test("extractWeightKg: null → null", () => assert.equal(extractWeightKg(null), null));

// ── 2. Stale localStorage — caso principal ────────────────────────────────────

test("carrito desactualizado: precio 130c → 85c corregido", () => {
  const cart  = [item("car-036", { variantId: "v036", unitPriceCents: 130 })];
  const map   = priceMap([{ id: "car-036", base: 85, variants: [["v036", 85]] }]);
  const { cart: s, changed, unavailable } = syncCartWithPriceMap(cart, map);
  assert.equal(changed.length, 1);
  assert.equal(changed[0].oldPriceCents, 130);
  assert.equal(changed[0].newPriceCents, 85);
  assert.equal(s[0].unitPriceCents, 85);
  assert.equal(unavailable.length, 0);
});

// ── 3. Precio ya correcto — idempotente ───────────────────────────────────────

test("precio ya correcto: sin cambios detectados", () => {
  const cart = [item("car-036", { variantId: "v036", unitPriceCents: 85 })];
  const map  = priceMap([{ id: "car-036", base: 85, variants: [["v036", 85]] }]);
  const { changed, unavailable } = syncCartWithPriceMap(cart, map);
  assert.equal(changed.length, 0);
  assert.equal(unavailable.length, 0);
});

// ── 4. Variante eliminada ─────────────────────────────────────────────────────

test("variante no encontrada → unavailable", () => {
  const cart = [item("p1", { variantId: "v-gone", unitPriceCents: 100 })];
  const map  = priceMap([{ id: "p1", base: 100, variants: [["v-other", 100]] }]);
  const { unavailable, changed } = syncCartWithPriceMap(cart, map);
  assert.equal(unavailable.length, 1);
  assert.equal(changed.length, 0);
});

// ── 5. Producto despublicado ──────────────────────────────────────────────────

test("producto no en mapa (despublicado) → unavailable", () => {
  const cart = [item("p-gone", { unitPriceCents: 200 })];
  const map  = priceMap([]);
  const { unavailable } = syncCartWithPriceMap(cart, map);
  assert.equal(unavailable.length, 1);
});

// ── 6. Producto por peso (TPE) ────────────────────────────────────────────────

test("producto peso: recalcula desde base_price_cents × kg", () => {
  // 1,5 kg al precio anterior 1000c/kg = 1500c; nuevo 1200c/kg → 1800c
  const cart = [item("tpe-1", { variantId: null, variantName: "1,5 kg", unitPriceCents: 1500 })];
  const map  = priceMap([{ id: "tpe-1", base: 1200 }]);
  const { cart: s, changed } = syncCartWithPriceMap(cart, map);
  assert.equal(changed.length, 1);
  assert.equal(changed[0].newPriceCents, 1800); // 1200 × 1.5
  assert.equal(s[0].unitPriceCents, 1800);
});

test("producto peso: sin cambio cuando base_price_cents igual", () => {
  const cart = [item("tpe-1", { variantId: null, variantName: "1 kg", unitPriceCents: 1000 })];
  const map  = priceMap([{ id: "tpe-1", base: 1000 }]);
  const { changed } = syncCartWithPriceMap(cart, map);
  assert.equal(changed.length, 0);
});

// ── 7. Mezcla: 1 cambiado, 1 igual, 1 no disponible ─────────────────────────

test("mezcla: changed + same + unavailable se manejan de forma independiente", () => {
  const cart = [
    item("p1", { variantId: "v1", unitPriceCents: 130 }), // cambia
    item("p2", { variantId: "v2", unitPriceCents: 85  }), // igual
    item("p3", { variantId: "v3", unitPriceCents: 200 }), // no disponible
  ];
  const map = priceMap([
    { id: "p1", base: 85, variants: [["v1", 85]] },
    { id: "p2", base: 85, variants: [["v2", 85]] },
    // p3 no está en el mapa
  ]);
  const { cart: s, changed, unavailable } = syncCartWithPriceMap(cart, map);
  assert.equal(changed.length, 1);
  assert.equal(changed[0].newPriceCents, 85);
  assert.equal(unavailable.length, 1);
  assert.equal(unavailable[0].productId, "p3");
  assert.equal(s.length, 3, "items no disponibles permanecen en el carrito");
  assert.equal(s[2].unitPriceCents, 200, "precio del item no disponible no se modifica");
});

// ── 8. Verificación del pedido de referencia: $2.68 ──────────────────────────

test("1×Aliño 200g + 1×Ahumado 90g + 1×Pasta ajo 50g = $2.68 USD", () => {
  const cart = [
    item("car-036", { variantId: "v036", unitPriceCents: 85  }),
    item("car-046", { variantId: "v046", unitPriceCents: 130 }),
    item("car-045", { variantId: "v045", unitPriceCents: 53  }),
  ];
  const map = priceMap([
    { id: "car-036", base: 85,  variants: [["v036", 85 ]]  },
    { id: "car-046", base: 130, variants: [["v046", 130]]  },
    { id: "car-045", base: 53,  variants: [["v045", 53 ]]  },
  ]);
  const { cart: s, changed, unavailable } = syncCartWithPriceMap(cart, map);
  assert.equal(changed.length, 0);
  assert.equal(unavailable.length, 0);
  const total = s.reduce((acc, it) => acc + it.unitPriceCents * it.quantity, 0);
  assert.equal(total, 268, `85+130+53=268c=$2.68; recibido ${total}c`);
});

// ── 9. Código fuente: sync en restore de localStorage ────────────────────────

test("restore de localStorage llama buildProductPriceMap y syncCartWithPriceMap", () => {
  assert.ok(
    src.includes("buildProductPriceMap(categories)"),
    "restore effect debe llamar buildProductPriceMap(categories)",
  );
  assert.ok(
    src.includes("syncCartWithPriceMap(parsed, pageMap)"),
    "restore effect debe llamar syncCartWithPriceMap con los datos de localStorage",
  );
  assert.ok(
    src.includes("setPriceAlerts({ changed: result.changed, unavailable: result.unavailable })"),
    "restore effect debe llamar setPriceAlerts cuando detecta cambios",
  );
});

// ── 10. Código fuente: re-validación al abrir el carrito ──────────────────────

test("cartOpen useEffect llama fetchPriceMapFromApi con restaurantId para aislamiento", () => {
  assert.ok(
    src.includes("fetchPriceMapFromApi(supabaseUrl, publishableKey, restaurant.id, productIds)"),
    "cartOpen effect debe llamar fetchPriceMapFromApi con restaurantId",
  );
  assert.ok(
    src.includes("syncCartWithPriceMap(cart, freshMap)"),
    "cartOpen effect debe sincronizar con datos frescos de API",
  );
  assert.ok(
    src.includes("}, [cartOpen]);"),
    "cartOpen effect debe usar [cartOpen] como dependencia",
  );
});

// ── 11. Código fuente: botón de envío bloqueado ───────────────────────────────

test("botón de envío bloqueado cuando hay items no disponibles o está verificando", () => {
  assert.ok(
    src.includes("!hasUnavailable") && src.includes("!isChecking"),
    "canSend debe excluir hasUnavailable e isChecking",
  );
  assert.ok(
    src.includes("Verificando precios"),
    "botón debe mostrar 'Verificando precios' mientras verifica",
  );
  assert.ok(
    src.includes("Elimina los productos no disponibles"),
    "botón debe mostrar mensaje de bloqueo cuando hay items no disponibles",
  );
  assert.ok(
    src.includes("aria-busy={isChecking}"),
    "botón debe tener aria-busy durante la verificación para accesibilidad",
  );
});

// ── 12. Código fuente: clearCart limpia priceAlerts ──────────────────────────

test("clearCart resetea priceAlerts junto con el carrito", () => {
  assert.ok(
    src.includes("setCart([]); setPriceAlerts(null)"),
    "clearCart debe llamar setPriceAlerts(null) junto con setCart([])",
  );
});

// ── 13. Código fuente: error de red — no enviar en silencio ──────────────────

test("error de verificación muestra aviso recuperable, no silencia el fallo", () => {
  assert.ok(
    src.includes('priceCheckStatus === "error"'),
    "debe existir estado de error para fallos de red",
  );
  assert.ok(
    src.includes("No se pudieron verificar los precios con el servidor"),
    "error de red debe mostrar mensaje visible al usuario",
  );
  assert.ok(
    src.includes("Continuar de todos modos"),
    "usuario debe poder continuar tras un error de red",
  );
});
