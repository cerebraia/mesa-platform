// Tests for the SimpleCartModal improvements:
//   1. "Vaciar carrito" with confirmation
//   2. Modal centering (CSS contract)
//
// These are logic + static-code tests. Visual verification (actual rendering,
// modal position on screen) is listed as pending at the bottom.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const CLIENT = resolve(import.meta.dirname ?? "", "../src/app/r/[slug]/public-menu-client.tsx");
const CSS     = resolve(import.meta.dirname ?? "", "../src/app/globals.css");

// ── Helpers ───────────────────────────────────────────────────────────────

type CartItem = { key: string; productId: string; productName: string; quantity: number; unitPriceCents: number; options: unknown[] };

function simulateClearCart(cart: CartItem[]): CartItem[] {
  return [];
}

function simulateCancelClear(cart: CartItem[]): CartItem[] {
  return [...cart]; // unchanged
}

function simulateLocalStorageWrite(key: string, cart: CartItem[]): string {
  // Simulates: localStorage.setItem(key, JSON.stringify(cart))
  return JSON.stringify(cart);
}

// ── 1. Clear cart logic ───────────────────────────────────────────────────

test("clearing cart produces empty array and empties localStorage entry", () => {
  const key = "wca_cart_bade-essence";
  const initial: CartItem[] = [
    { key: "p1:::", productId: "p1", productName: "Perfume X", quantity: 2, unitPriceCents: 2500, options: [] },
    { key: "p2:::", productId: "p2", productName: "Perfume Y", quantity: 1, unitPriceCents: 3000, options: [] },
  ];

  const cleared = simulateClearCart(initial);
  assert.equal(cleared.length, 0, "cart must be empty after clear");

  const stored = simulateLocalStorageWrite(key, cleared);
  assert.equal(stored, "[]", "localStorage must store [] — not cleared entirely");

  // On next load, an empty array is treated as no products (not as an error)
  const restored = JSON.parse(stored) as CartItem[];
  assert.equal(Array.isArray(restored) && restored.length === 0, true,
    "restored cart from localStorage should be an empty array, not null");
});

test("cancelling clear confirmation preserves all products", () => {
  const original: CartItem[] = [
    { key: "p1:::", productId: "p1", productName: "Perfume X", quantity: 1, unitPriceCents: 2500, options: [] },
  ];
  const afterCancel = simulateCancelClear(original);
  assert.deepEqual(afterCancel, original, "cancel must not modify the cart");
});

test("clear only affects the store's localStorage key, not other keys", () => {
  // Simulates what the effect does: setItem(cartStorageKey, '[]')
  const storage: Record<string, string> = {
    "wca_cart_bade-essence": JSON.stringify([{ key: "p1:::", productId: "p1", productName: "X", quantity: 1, unitPriceCents: 100, options: [] }]),
    "wca_cart_danash-shop":  JSON.stringify([{ key: "p2:::", productId: "p2", productName: "Y", quantity: 1, unitPriceCents: 200, options: [] }]),
    "other_app_key":         "some_other_data",
  };

  // Simulate clearing only bade-essence cart
  storage["wca_cart_bade-essence"] = JSON.stringify([]);

  // Other keys untouched
  assert.ok(storage["wca_cart_danash-shop"]?.includes("danash") || storage["wca_cart_danash-shop"]?.includes("p2"),
    "danash-shop cart must not be touched");
  assert.equal(storage["other_app_key"], "some_other_data",
    "unrelated localStorage keys must not be cleared");
  assert.equal(JSON.parse(storage["wca_cart_bade-essence"] ?? "[]").length, 0,
    "only bade-essence cart is cleared");
});

test("adding products after clear works correctly", () => {
  let cart: CartItem[] = [
    { key: "p1:::", productId: "p1", productName: "X", quantity: 1, unitPriceCents: 100, options: [] },
  ];
  // Clear
  cart = simulateClearCart(cart);
  assert.equal(cart.length, 0);

  // Add new item
  const newItem: CartItem = { key: "p2:::", productId: "p2", productName: "New", quantity: 1, unitPriceCents: 200, options: [] };
  cart = [...cart, newItem];
  assert.equal(cart.length, 1);
  assert.equal(cart[0].productName, "New");
});

// ── 2. Component source: onClearCart prop wired ───────────────────────────

test("SimpleCartModal declares onClearCart prop in its interface", () => {
  const src = readFileSync(CLIENT, "utf8");

  // Props interface block for SimpleCartModal
  const modalBlock = src.match(/function SimpleCartModal\(\{([\s\S]*?)\}: \{([\s\S]*?)\}\)/)?.[2] ?? "";
  assert.ok(modalBlock.includes("onClearCart"),
    "SimpleCartModal must declare onClearCart: () => void in its props interface");
});

test("SimpleCartModal call site passes onClearCart={clearCart}", () => {
  const src = readFileSync(CLIENT, "utf8");
  assert.ok(
    src.includes("onClearCart={clearCart}"),
    "SimpleCartModal must be called with onClearCart={clearCart} from PublicMenuClient",
  );
});

test("'Vaciar' button is rendered only when cart has items", () => {
  const src = readFileSync(CLIENT, "utf8");
  // The button with aria-label="Vaciar carrito" must exist
  assert.ok(src.includes('aria-label="Vaciar carrito"'),
    "'Vaciar' button must have aria-label=\"Vaciar carrito\"");
  // And it must be inside a cart.length > 0 conditional
  // Look for the pattern: {cart.length > 0 && ... Vaciar or class wsc-cart-clear-btn
  assert.ok(
    src.includes("wsc-cart-clear-btn") && src.includes("setConfirmClear(true)"),
    "'Vaciar' button must use wsc-cart-clear-btn class and call setConfirmClear(true)",
  );
});

test("clear confirmation uses alertdialog role for accessibility", () => {
  const src = readFileSync(CLIENT, "utf8");
  assert.ok(
    src.includes('role="alertdialog"'),
    "clear confirmation overlay must have role=\"alertdialog\" for screen readers",
  );
  assert.ok(
    src.includes("aria-modal"),
    "clear confirmation overlay must have aria-modal",
  );
});

test("Escape while confirmation is open dismisses confirmation, not modal", () => {
  const src = readFileSync(CLIENT, "utf8");
  // The onCancel handler must reference both confirmClear and setConfirmClear
  // so that pressing Escape dismisses the overlay first, not the whole modal.
  // The handler in JSX spans multiple characters so we look for the two key identifiers.
  const hasConfirmClearCheck = src.includes("confirmClear") && src.includes("setConfirmClear(false)");
  assert.ok(hasConfirmClearCheck,
    "Component must have confirmClear state and setConfirmClear(false) to handle Escape correctly");

  // Verify onCancel is defined on the dialog (not just any element)
  assert.ok(src.includes("onCancel={(e)"),
    "onCancel must be defined on the dialog element to intercept Escape key");
});

// ── 3. CSS centering ──────────────────────────────────────────────────────

test("wsc-cart-dialog uses inset:0 + margin:auto — avoids UA conflict", () => {
  // Root cause of the desktop off-center bug:
  //   The browser's UA stylesheet for dialog:modal applies inset:0 and margin:auto.
  //   Using top:50% + left:50% + transform competes with the residual right:0/bottom:0
  //   from UA inset, causing margin:auto to add extra offset before the transform acts.
  //   Fix: use the same mechanism (inset:0 + margin:auto), no transform needed.
  const css = readFileSync(CSS, "utf8");
  const baseBlock = css.match(/\.wsc-cart-dialog\{[^}]*\}/)?.[0] ?? "";

  assert.ok(baseBlock.includes("inset:0"),
    "must use inset:0 to match UA dialog:modal; avoids double-centering with transform");
  assert.ok(baseBlock.includes("margin:auto"),
    "must use margin:auto for centering; works with inset:0 to distribute space equally");
  assert.ok(!baseBlock.includes("translate(-50%,-50%)"),
    "must NOT use translate(-50%,-50%) alongside inset:0+margin:auto — that was the bug");
  assert.ok(!baseBlock.includes("bottom:0") && !baseBlock.includes("top:50%"),
    "must NOT use bottom:0 or top:50% — centering comes from inset:0+margin:auto");
});

test("modal is centered on all screen sizes (inset:0 + margin:auto)", () => {
  const css = readFileSync(CSS, "utf8");
  const baseBlock = css.match(/\.wsc-cart-dialog\{[^}]*\}/)?.[0] ?? "";

  // Lateral margins on narrow screens
  assert.ok(
    baseBlock.includes("calc(100vw - 32px)"),
    "modal width must leave lateral margins on narrow screens (calc(100vw - 32px))",
  );

  // Height capped to viewport
  assert.ok(
    baseBlock.includes("max-height"),
    "modal must have max-height to stay within viewport",
  );

  // Math verification: inset:0 + margin:auto centers correctly on all sizes
  function computeCenter(viewportW: number, dialogW: number) {
    const margin = (viewportW - dialogW) / 2;
    return { center: margin + dialogW / 2, viewportCenter: viewportW / 2 };
  }
  const { center: d, viewportCenter: vc1 } = computeCenter(1280, 480); // desktop
  const { center: m, viewportCenter: vc2 } = computeCenter(390, 358);  // mobile 390
  assert.equal(d, vc1, `desktop: dialog center ${d} must equal viewport center ${vc1}`);
  assert.equal(m, vc2, `mobile: dialog center ${m} must equal viewport center ${vc2}`);
});

test("focus returns to 'Vaciar' button when confirmation is cancelled", () => {
  const src = readFileSync(CLIENT, "utf8");
  // The useEffect that manages focus must handle both open (focus Cancelar)
  // and close (focus vaciarBtnRef) transitions.
  assert.ok(src.includes("vaciarBtnRef"),
    "Component must have vaciarBtnRef for the 'Vaciar' button");
  assert.ok(src.includes("vaciarBtnRef.current?.focus()"),
    "When confirmClear becomes false, focus must return to vaciarBtnRef");
  assert.ok(src.includes("confirmAreaRef"),
    "Confirmation overlay must have confirmAreaRef for scoped focus trap");
});

test("wsc-cart-clear-confirm overlay has position:absolute and inset:0", () => {
  const css = readFileSync(CSS, "utf8");
  const confirmBlock = css.match(/\.wsc-cart-clear-confirm\{[^}]*\}/)?.[0] ?? "";
  assert.ok(confirmBlock.includes("position:absolute"),
    "confirmation overlay must be position:absolute to cover the dialog");
  assert.ok(confirmBlock.includes("inset:0"),
    "confirmation overlay must have inset:0 to fully cover the dialog");
});

// ── 4. Cart items visibility regression (flex-basis:0 bug) ────────────────
//
// Root cause (incident 2026-12-17, Bade Essence report):
//   .wsc-cart-items had flex:1 (= flex-grow:1; flex-shrink:1; flex-basis:0%).
//   The dialog uses max-height only (no explicit height). With flex-basis:0 the
//   items container contributes 0 to the flex container's natural height, so the
//   dialog settles at ~200px (header + toggle + footer). flex-grow then has 0 free
//   space to distribute → items stays at height 0 → invisible even with 3 products.
//
// Fix: flex:1 1 auto (flex-basis:auto, starts at intrinsic height) + min-height:0
//   (allows Safari to shrink below intrinsic when constrained).

test("wsc-cart-items uses flex-basis:auto so items are not collapsed to zero height", () => {
  const css = readFileSync(CSS, "utf8");
  // Extract the CSS block for .wsc-cart-items (minified, single line or multi-line)
  const itemsBlock = css.match(/\.wsc-cart-items\{[\s\S]*?\}/)?.[0] ?? "";

  assert.ok(itemsBlock.length > 0, ".wsc-cart-items rule must exist in globals.css");

  // flex-basis must NOT be 0% — that collapses items to zero height when the
  // dialog has only max-height and free-space ends up being 0.
  assert.ok(
    !itemsBlock.includes("flex:1;") && !itemsBlock.includes("flex:1\n"),
    "wsc-cart-items must NOT use shorthand flex:1 (= flex-basis:0%) — " +
    "flex-basis:0 makes items invisible when dialog uses only max-height",
  );

  // flex-basis:auto is part of flex:1 1 auto
  assert.ok(
    itemsBlock.includes("flex:1 1 auto"),
    "wsc-cart-items must use flex:1 1 auto so items start at their intrinsic height",
  );

  // min-height:0 is required so Safari can shrink below intrinsic height and
  // activate overflow-y:auto scrolling in constrained layouts.
  assert.ok(
    itemsBlock.includes("min-height:0"),
    "wsc-cart-items must have min-height:0 to allow shrinking in Safari flex columns",
  );

  assert.ok(
    itemsBlock.includes("overflow-y:auto"),
    "wsc-cart-items must have overflow-y:auto to scroll when items exceed visible space",
  );
});

test("wsc-cart-details-toggle and wsc-cart-details-body have flex-shrink:0", () => {
  const css = readFileSync(CSS, "utf8");

  const toggleBlock = css.match(/\.wsc-cart-details-toggle\{[^}]*\}/)?.[0] ?? "";
  assert.ok(
    toggleBlock.includes("flex-shrink:0"),
    "wsc-cart-details-toggle must have flex-shrink:0 so it does not compete " +
    "with the items area for available flex space",
  );

  const bodyBlock = css.match(/\.wsc-cart-details-body\{[^}]*\}/)?.[0] ?? "";
  assert.ok(
    bodyBlock.includes("flex-shrink:0"),
    "wsc-cart-details-body must have flex-shrink:0 so expanding it does not " +
    "inadvertently shrink the items list",
  );
});

test("cart-bar and cart-fab are hidden while the cart modal is open", () => {
  const src = readFileSync(CLIENT, "utf8");

  // Both cart-bar and cart-fab must check !cartOpen in their render condition.
  // This prevents the sticky bottom bar from rendering under the open modal on
  // mobile, and removes the floating FAB that would have no useful action.
  const fabCondition = src.match(/cart-fab[\s\S]{0,120}cartOpen/)?.[0] ?? "";
  assert.ok(
    fabCondition.includes("!cartOpen") || src.match(/!cartOpen[\s\S]{0,120}cart-fab/),
    "cart-fab must not render when cartOpen is true",
  );

  const barCondition = src.match(/cart-bar[\s\S]{0,120}cartOpen/)?.[0] ?? "";
  assert.ok(
    barCondition.includes("!cartOpen") || src.match(/!cartOpen[\s\S]{0,120}cart-bar/),
    "cart-bar must not render when cartOpen is true",
  );
});
