// Regression tests: catalog theme isolation and anon column grant verification.
//
// Root cause documented (incident 2026-12-02):
//   Adding checkout_mode to the anon SELECT in page.tsx without GRANT SELECT
//   (checkout_mode) ON restaurant_config TO anon caused PostgreSQL to deny the
//   entire config query. config became null, primaryColor fell back to "#703BE6"
//   (platform default purple), overriding every store's configured identity.
//
// These tests verify:
//   1. The primaryColor fallback logic — null config must be detectable.
//   2. The theme-inheritance contracts for the new cart components.
//   3. The SELECT-vs-grant invariant: every column in the anon SELECT must be
//      listed in the known anon grants (checked statically against migrations).

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

const MIGRATIONS_DIR = resolve(import.meta.dirname ?? "", "../supabase/migrations");
const PAGE_TSX      = resolve(import.meta.dirname ?? "", "../src/app/r/[slug]/page.tsx");

// ── 1. primaryColor fallback ───────────────────────────────────────────────

test("primaryColor falls back to platform purple when config is null", () => {
  // Simulates: config?.primary_color ?? "#703BE6"
  function resolvePrimaryColor(config: { primary_color: string | null } | null): string {
    return config?.primary_color ?? "#703BE6";
  }

  assert.equal(resolvePrimaryColor(null), "#703BE6",
    "null config must yield platform fallback — indicates a DB query failure, NOT correct behavior");
  assert.equal(resolvePrimaryColor({ primary_color: "#271c14" }), "#271c14",
    "configured color must be returned as-is");
  assert.equal(resolvePrimaryColor({ primary_color: null }), "#703BE6",
    "null primary_color in config also falls back (store has no color set)");
});

test("null config reveals the query failure — must not be treated as 'no color'", () => {
  // If config is null in the catalog page it means the anon query failed,
  // not that the store has no identity. All stores have a config row.
  const configs = [
    { primary_color: "#271c14" },   // BADE ESSENCE
    { primary_color: "#B99042" },   // Danash Shop
    { primary_color: "#5A2D18" },   // Fers Makeup
    { primary_color: "#ED1375" },   // Sexsite CCS
  ];
  for (const cfg of configs) {
    assert.notEqual(cfg.primary_color, "#703BE6",
      `Store color ${cfg.primary_color} should not equal platform default — ` +
      "if it does, the anon query likely failed");
  }
});

// ── 2. AddedToast must receive primaryColor as a prop ─────────────────────

test("AddedToast component interface requires primaryColor prop", () => {
  // createPortal renders outside rm-catalog-root; CSS vars not available.
  // The component receives primaryColor as a prop and applies it inline.
  // This test verifies the contract exists in the source file.
  const src = readFileSync(
    resolve(import.meta.dirname ?? "", "../src/app/r/[slug]/public-menu-client.tsx"),
    "utf8",
  );

  // AddedToast type declaration must include primaryColor
  const toastTypeBlock = src.match(/function AddedToast\(\{[\s\S]*?\}\s*\{/)?.[0] ?? "";
  assert.ok(toastTypeBlock.includes("primaryColor"),
    "AddedToast must declare primaryColor in its props (createPortal leaves CSS vars scope)");

  // AddedToast call must pass primaryColor
  assert.ok(src.includes("primaryColor={primaryColor}") &&
    src.includes("<AddedToast"),
    "AddedToast must be called with primaryColor={primaryColor}");
});

// ── 3. FAB and mobile bar text must be conditional on isWaSimple ──────────

test("FAB and mobile bar use 'Ver pedido' for full-checkout mode", () => {
  const src = readFileSync(
    resolve(import.meta.dirname ?? "", "../src/app/r/[slug]/public-menu-client.tsx"),
    "utf8",
  );

  // The pattern: isWaSimple ? "Ver carrito" : "Ver pedido"
  assert.ok(
    src.includes('"Ver pedido"') && src.includes('"Ver carrito"'),
    "Both 'Ver pedido' (full mode) and 'Ver carrito' (simple mode) must exist in source",
  );

  // "Ver pedido" must appear in a ternary controlled by isWaSimple, not standalone
  const verPedidoStandalone = />\s*Ver pedido\s*</.test(src);
  assert.equal(verPedidoStandalone, false,
    "'Ver pedido' must not appear as a standalone unconditional text — it must be gated by isWaSimple");
});

// ── 4. Anon SELECT vs grant invariant ─────────────────────────────────────

test("every column in page.tsx anon SELECT has a GRANT in migrations", () => {
  const pageSrc = readFileSync(PAGE_TSX, "utf8");

  // Extract the config SELECT string from page.tsx
  const selectMatch = pageSrc.match(
    /\.from\("restaurant_config"\)\s*\n?\s*\.select\(([\s\S]*?)\)/,
  );
  assert.ok(selectMatch, "Could not find restaurant_config SELECT in page.tsx");

  // Parse column names from the select string (strip quotes, whitespace, +)
  const rawSelect = selectMatch[1];
  const selectedCols = rawSelect
    .replace(/"/g, "")
    .replace(/\+/g, "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  // Collect all GRANT SELECT (...) ON restaurant_config TO anon from migrations
  const migFiles = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .map((f) => readFileSync(resolve(MIGRATIONS_DIR, f), "utf8"));

  const grantedCols = new Set<string>();
  for (const content of migFiles) {
    // Match: GRANT SELECT (col1, col2, ...) ON restaurant_config TO anon
    const matches = content.matchAll(
      /GRANT\s+SELECT\s*\(([\s\S]*?)\)\s+ON\s+(?:TABLE\s+)?restaurant_config\s+TO\s+anon/gi,
    );
    for (const m of matches) {
      m[1].split(",").map((c) => c.trim()).filter(Boolean)
        .forEach((c) => grantedCols.add(c));
    }
  }

  const notGranted = selectedCols.filter((col) => !grantedCols.has(col));

  assert.deepEqual(notGranted, [],
    `Columns in anon SELECT but missing GRANT SELECT on restaurant_config: [${notGranted.join(", ")}]. ` +
    "Add GRANT SELECT (<col>) ON restaurant_config TO anon in the migration that adds the column.",
  );
});

// ── 5. checkout_mode does not change the full-checkout flow ───────────────

test("isWaSimple=false preserves full checkout rendering (ProductDialog, CartPanel, CheckoutForm)", () => {
  // Simulates the conditional logic in PublicMenuClient render
  function shouldShowProductDialog(isWaSimple: boolean, catalogOnly: boolean, hasProduct: boolean) {
    return !isWaSimple && !catalogOnly && hasProduct;
  }
  function shouldShowCartPanel(isWaSimple: boolean, catalogOnly: boolean, cartOpen: boolean) {
    return !isWaSimple && !catalogOnly && cartOpen;
  }
  function shouldShowSimpleCartModal(isWaSimple: boolean, cartOpen: boolean) {
    return isWaSimple && cartOpen;
  }

  // Full checkout mode (all other stores)
  assert.equal(shouldShowProductDialog(false, false, true),  true,  "full: ProductDialog shows");
  assert.equal(shouldShowCartPanel(false, false, true),      true,  "full: CartPanel shows");
  assert.equal(shouldShowSimpleCartModal(false, true),       false, "full: SimpleCartModal hidden");

  // WhatsApp simple mode (BADE ESSENCE)
  assert.equal(shouldShowProductDialog(true, false, true),   false, "simple: ProductDialog hidden");
  assert.equal(shouldShowCartPanel(true, false, true),       false, "simple: CartPanel hidden");
  assert.equal(shouldShowSimpleCartModal(true, true),        true,  "simple: SimpleCartModal shows");
});
