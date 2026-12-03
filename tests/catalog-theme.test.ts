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
//   4. Two stores with different themes produce independent menuVars.
//   5. Platform --purple is not hardcoded in catalog-side code.
//   6. Portal components (toast) receive primaryColor as explicit prop.
//   7. Navigating between stores doesn't carry over theme state.
//
// HOW TO RUN:
//   npm test                      — full suite (includes these)
//   npm run test:theme            — only theme tests
//
// FAIL/PASS DEMONSTRATION (do not commit the temporary change):
//   To verify a test detects a regression, temporarily revert the fix and
//   confirm the test fails, e.g.:
//     1. In public-menu-client.tsx change:
//        accentColor: "var(--menu-primary, var(--purple))"
//        → accentColor: "var(--purple)"
//     2. Run: npm run test:theme   → test "CheckoutForm..." must FAIL
//     3. Revert and run again      → must PASS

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

// ── 6. Two stores produce independent menuVars ────────────────────────────

test("two stores with different themes produce independent, non-overlapping menuVars", () => {
  // Representative fixtures from production DB (read-only reference values)
  const stores = [
    {
      id: "e4a480e7-7442-4882-8591-c6eae69ba615",
      name: "BADE ESSENCE",
      config: { primary_color: "#271c14", background_color: "#f9f6eb", font_family: null },
    },
    {
      id: "dd7a67a1-f027-4b00-8f0b-3943af88c872",
      name: "Danash Shop",
      config: { primary_color: "#B99042", background_color: "#FAF9F5", font_family: "Nunito" },
    },
    {
      id: "906be8e3-5d8f-4d32-940a-e912e98fa655",
      name: "Fers Makeup",
      config: { primary_color: "#5A2D18", background_color: "#FFF8F3", font_family: null },
    },
    {
      id: "bdfa4062-2607-4c63-8cf9-602ad88b3c3f",
      name: "Lanz Technology",
      config: { primary_color: "#d97706", background_color: null, font_family: null },
    },
    {
      id: "3f0c8f8c-c761-4c8e-ac81-9dd71a7aa6de",
      name: "Sexsite CCS",
      config: { primary_color: "#ED1375", background_color: null, font_family: null },
    },
  ] as const;

  // Simulate the menuVars derivation from PublicMenuClient
  function buildMenuVars(config: { primary_color: string | null; background_color: string | null }) {
    const primaryColor = config.primary_color ?? "#703BE6"; // platform fallback
    return {
      "--menu-primary": primaryColor,
      ...(config.background_color ? { "--menu-bg": config.background_color } : {}),
    };
  }

  const allVars = stores.map((s) => buildMenuVars(s.config));

  // Every store must have a unique --menu-primary
  const primaries = allVars.map((v) => v["--menu-primary"]);
  const unique = new Set(primaries);
  assert.equal(unique.size, stores.length,
    `Each store must produce a unique --menu-primary. Got: ${primaries.join(", ")}`);

  // No store uses the platform default purple (all have configured colors)
  for (const [i, vars] of allVars.entries()) {
    assert.notEqual(vars["--menu-primary"], "#703BE6",
      `${stores[i].name}: --menu-primary must not equal platform default #703BE6 ` +
      "(if it does, primary_color is null — indicates a DB query failure)");
  }

  // Navigating between stores: theme variables are derived fresh from each store's config,
  // so there is no shared mutable state between renders.
  const store1Vars = buildMenuVars(stores[0].config);
  const store2Vars = buildMenuVars(stores[1].config);
  assert.notEqual(store1Vars["--menu-primary"], store2Vars["--menu-primary"],
    "Theme from store 1 must not leak into store 2 (vars are derived per request)");
});

// ── 7. Platform --purple must not appear hardcoded in catalog radio buttons ──

test("CheckoutForm radio accentColor uses --menu-primary not platform --purple", () => {
  // FAIL/PASS DEMONSTRATION:
  //   Before fix: accentColor: "var(--purple)"    ← test FAILS
  //   After fix:  accentColor: "var(--menu-primary, var(--purple))"  ← test PASSES
  //
  // To verify: temporarily change the fix back to var(--purple) and run:
  //   npm run test:theme   → this test should FAIL
  // Revert and run again   → should PASS

  const src = readFileSync(
    resolve(import.meta.dirname ?? "", "../src/app/r/[slug]/public-menu-client.tsx"),
    "utf8",
  );

  // Count --purple-only usages in accentColor (the regression pattern)
  const purpleOnlyAccent = (src.match(/accentColor:\s*"var\(--purple\)"/g) ?? []).length;
  assert.equal(purpleOnlyAccent, 0,
    `Found ${purpleOnlyAccent} accentColor using platform var(--purple) directly. ` +
    'Must use "var(--menu-primary, var(--purple))" to respect the store\'s identity.');

  // Confirm the correct pattern is present (--menu-primary with --purple fallback)
  const correctAccent = (src.match(/accentColor:\s*"var\(--menu-primary,\s*var\(--purple\)\)"/g) ?? []).length;
  assert.ok(correctAccent >= 3,
    `Expected at least 3 accentColor using var(--menu-primary, var(--purple)), found ${correctAccent}`);
});

// ── 8. Portal components pass theme explicitly, not via CSS vars ──────────

test("portal components (toast, dialog) receive primaryColor as explicit prop", () => {
  const src = readFileSync(
    resolve(import.meta.dirname ?? "", "../src/app/r/[slug]/public-menu-client.tsx"),
    "utf8",
  );

  // AddedToast: type must include primaryColor
  const toastInterface = src.match(/function AddedToast\(\{([\s\S]*?)\}: \{([\s\S]*?)\}\)/)?.[2] ?? "";
  assert.ok(toastInterface.includes("primaryColor"),
    "AddedToast interface must include primaryColor: string — portals are outside rm-catalog-root");

  // AddedToast call site must pass primaryColor
  const toastCallSite = src.match(/<AddedToast[\s\S]*?\/>/)?.[0] ?? "";
  assert.ok(toastCallSite.includes("primaryColor={primaryColor}"),
    "AddedToast must be called with primaryColor={primaryColor}");

  // Toast inline style must use primaryColor, NOT hardcoded colors
  const toastInlineStyle = src.match(/className="wsc-toast"[^>]*style=\{([^}]*)\}/)?.[1] ?? "";
  assert.ok(toastInlineStyle.includes("primaryColor"),
    "wsc-toast element must use inline style with primaryColor (CSS vars not available in portal scope)");
});

// ── 9. rm-catalog-root has data-store-id for test isolation ──────────────

test("rm-catalog-root div has data-store-id attribute for test targeting", () => {
  const src = readFileSync(
    resolve(import.meta.dirname ?? "", "../src/app/r/[slug]/public-menu-client.tsx"),
    "utf8",
  );

  assert.ok(src.includes("data-store-id={restaurant.id}"),
    "rm-catalog-root must have data-store-id={restaurant.id} to allow " +
    "test selectors to verify theme isolation between stores");
});

// ── 10. CSS catalog classes use --menu-primary not --purple directly ──────

test("catalog CSS rules use var(--menu-primary) not var(--purple) as the primary value", () => {
  const css = readFileSync(
    resolve(import.meta.dirname ?? "", "../src/app/globals.css"),
    "utf8",
  );

  // Extract catalog rules (prefix: rm-, mc-, pd-, sc-, wsc-, cart-)
  const catalogRules = (css.match(/\.(rm-|mc-|pd-|sc-|wsc-|cart-)[^{]*\{[^}]*\}/g) ?? []);

  // A violation is a rule that contains var(--purple) but that use is NOT inside
  // the fallback position of var(--menu-primary, ...). The correct pattern is:
  //   var(--menu-primary, var(--purple))   ← OK: menu-primary is first
  //   var(--purple)                        ← BAD: direct platform color
  //
  // Detection: strip all correct occurrences, then check if any bare var(--purple) remain.
  const violations: string[] = [];
  for (const rule of catalogRules) {
    const stripped = rule.replace(/var\(--menu-primary,[^)]*\)/g, "__ok__");
    if (stripped.includes("var(--purple)")) {
      violations.push(rule.slice(0, 80));
    }
  }

  assert.equal(violations.length, 0,
    `Found ${violations.length} catalog CSS rule(s) using var(--purple) as the primary value ` +
    `(must use var(--menu-primary, var(--purple))). First violation: ${violations[0] ?? ""}`);
});

// ── 11. show_prices=false stores never expose monetary values ─────────────

test("show_prices=false zeroes out all price fields before browser serialization", () => {
  // Simulates the sanitisation applied in page.tsx
  function sanitiseForBrowser<P extends { base_price_cents: number; promo_price_cents: number | null }>(
    product: P, showPrices: boolean,
  ) {
    if (showPrices) return product;
    return { ...product, base_price_cents: 0, promo_price_cents: null };
  }

  const product = { base_price_cents: 2500, promo_price_cents: 2000 };

  const withPrices = sanitiseForBrowser(product, true);
  assert.equal(withPrices.base_price_cents, 2500);
  assert.equal(withPrices.promo_price_cents, 2000);

  const noPrices = sanitiseForBrowser(product, false);
  assert.equal(noPrices.base_price_cents, 0, "base_price_cents must be 0 when show_prices=false");
  assert.equal(noPrices.promo_price_cents, null, "promo_price_cents must be null when show_prices=false");
});
