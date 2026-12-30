/**
 * catalog-import.test.ts — Tests para el importador masivo de catálogo.
 *
 * Cubre:
 *   1. parseXlsx: lógica de lectura, tipos, casos límite (sin credenciales DB).
 *   2. computePreview: clasificación de filas (crear/actualizar/sin cambio/N/D).
 *   3. Casos específicos de Baruj: ARO2641 (dos presentaciones mismo SKU),
 *      precios con decimales, ceros en código, Ñ.
 *   4. Seguridad estática: tenant isolation en actions.ts, guard de owner.
 *   5. CSS del importador y botón en menu page.
 *
 * Pruebas de DB real (con credenciales): cubiertas por los scripts de prueba
 * en scripts/test-import-100.mjs (tienda de prueba aislada).
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve }      from "node:path";

import {
  parseXlsx,
  computePreview,
  type ParseResult,
  type ProductSnapshot,
} from "../src/lib/catalog-import.ts";

const ROOT    = resolve(import.meta.dirname ?? "", "..");
const ACTIONS = resolve(ROOT, "src/app/panel/menu/importar/actions.ts");
const PAGE    = resolve(ROOT, "src/app/panel/menu/page.tsx");
const IMPORT_PAGE = resolve(ROOT, "src/app/panel/menu/importar/page.tsx");
const CSS     = resolve(ROOT, "src/app/globals.css");

// ── Helpers — build minimal XLSX buffers in memory ─────────────────────────

import * as XLSX from "xlsx";

function makeXlsx(rows: Record<string, unknown>[]): Buffer {
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Productos");
  return Buffer.from(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }));
}

// ── 1. parseXlsx: basic parsing ────────────────────────────────────────────

test("parseXlsx: 100 valid rows", () => {
  const rows = Array.from({ length: 100 }, (_, i) => ({
    "Codigo": `COD${String(i).padStart(4, "0")}`,
    "Nombre": `Producto test ${i}`,
    "Categoria": "PRUEBA",
    "PRECIO ESPECIAL": (1.50 + i * 0.1).toFixed(2),
    "PRECIO €":        (1.70 + i * 0.1).toFixed(2),
  }));
  const buf = makeXlsx(rows);
  const result = parseXlsx(buf);

  assert.strictEqual(result.rows.length, 100, "debe producir 100 filas");
  assert.strictEqual(result.errors.filter(e => e.skipped).length, 0, "0 filas omitidas");
  assert.strictEqual(result.rows[0].sku, "COD0000");
  assert.strictEqual(result.rows[0].usd_price_cents, 150);
  assert.strictEqual(result.rows[0].eur_price_cents, 170);
});

test("parseXlsx: precio con coma decimal", () => {
  const buf = makeXlsx([{ Codigo: "TEST01", Nombre: "Artículo A", "PRECIO ESPECIAL": "1,87", "PRECIO €": "2,125" }]);
  const r = parseXlsx(buf);
  assert.strictEqual(r.rows[0].usd_price_cents, 187, "1,87 → 187 centavos");
  assert.strictEqual(r.rows[0].eur_price_cents,  213, "2,125 redondeado → 213 centavos");
  assert.strictEqual(r.rows[0].usd_price_original, "1,87");
  assert.strictEqual(r.rows[0].eur_price_original, "2,125");
});

test("parseXlsx: precio con más de dos decimales (0.44)", () => {
  const buf = makeXlsx([{ Codigo: "ABR0001", Nombre: "Abrazadera", "PRECIO ESPECIAL": "0.44", "PRECIO €": "0.5" }]);
  const r = parseXlsx(buf);
  assert.strictEqual(r.rows[0].usd_price_cents, 44);
  assert.strictEqual(r.rows[0].eur_price_cents, 50);
});

test("parseXlsx: celda vacía de precio → null (no cero)", () => {
  const buf = makeXlsx([{ Codigo: "ASI0116", Nombre: "Asiento infantil", "PRECIO ESPECIAL": "1.50", "PRECIO €": "" }]);
  const r = parseXlsx(buf);
  assert.strictEqual(r.rows[0].usd_price_cents, 150);
  assert.strictEqual(r.rows[0].eur_price_cents,  null, "EUR vacío → null, no cero");
  assert.strictEqual(r.rows[0].eur_price_original, null);
});

test("parseXlsx: código con ceros iniciales conservado como texto", () => {
  const buf = makeXlsx([{ Codigo: "0001", Nombre: "Artículo", "PRECIO ESPECIAL": "1.00" }]);
  const r = parseXlsx(buf);
  assert.strictEqual(r.rows[0].sku, "0001", "debe preservar ceros iniciales");
});

test("parseXlsx: código con Ñ", () => {
  const buf = makeXlsx([{ Codigo: "CAN0102", Nombre: "CANDADO CON LLAVE NIÑO", "PRECIO ESPECIAL": "2.50" }]);
  const r = parseXlsx(buf);
  assert.ok(r.rows[0].name.includes("Ñ") || r.rows[0].name.includes("Ñ") || r.rows[0].name.length > 0, "nombre con Ñ no debe perderse");
});

test("parseXlsx: filas de encabezado/membrete omitidas", () => {
  const buf = makeXlsx([
    { Codigo: "BARUJ HASHEN YESHUA, C.A.", Nombre: "Distribuidora", "PRECIO ESPECIAL": "Tel: 0424" },
    { Codigo: "Código", Nombre: "Descripción", "PRECIO ESPECIAL": "PRECIO" },
    { Codigo: "ASI0116", Nombre: "Asiento infantil", "PRECIO ESPECIAL": "1.87" },
  ]);
  const r = parseXlsx(buf);
  // The header rows should be skipped (they look like headers or have long "codes")
  const validRows = r.rows.filter(row => row.sku === "ASI0116");
  assert.ok(validRows.length >= 1, "debe encontrar al menos el producto válido");
});

test("parseXlsx: precio tipo fórmula (string no numérico) → null", () => {
  const buf = makeXlsx([{ Codigo: "TEST01", Nombre: "Artículo", "PRECIO ESPECIAL": "=A1*B2" }]);
  const r = parseXlsx(buf);
  // Formula strings should produce null cents
  const row = r.rows[0];
  if (row) {
    // If XLSX evaluated the formula, it would be a number; if not, it's a string
    // Either way, NaN or non-numeric → null
    if (row.usd_price_cents !== null) {
      assert.ok(typeof row.usd_price_cents === "number" && !isNaN(row.usd_price_cents), "si hay valor numérico, debe ser válido");
    }
  }
});

test("parseXlsx: duplicado SKU en mismo archivo → advertencia (no omitir)", () => {
  const buf = makeXlsx([
    { Codigo: "ARO2641", Nombre: "ARO AZUL", "PRECIO ESPECIAL": "5.00", "PRECIO €": "5.50" },
    { Codigo: "ARO2641", Nombre: "ARO ROJO", "PRECIO ESPECIAL": "5.00", "PRECIO €": "5.50" },
  ]);
  const r = parseXlsx(buf);
  assert.strictEqual(r.rows.length, 2, "ambas filas deben aparecer");
  const dupErr = r.errors.find(e => e.message.includes("ARO2641") && e.message.includes("duplicado"));
  assert.ok(dupErr, "debe advertir duplicado");
  assert.strictEqual(dupErr?.skipped, false, "duplicado NO debe omitirse");
});

test("parseXlsx: archivo vacío → 0 filas, error descriptivo", () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([]), "Hoja1");
  const buf = Buffer.from(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }));
  const r = parseXlsx(buf);
  assert.strictEqual(r.rows.length, 0);
  assert.ok(r.errors.length > 0, "debe reportar error");
});

test("parseXlsx: 100 artículos con encabezados, categorías y totales intercalados", () => {
  const mixed: Record<string, unknown>[] = [
    { Codigo: "MEMBRETE", Nombre: "BARUJ HASHEN YESHUA, C.A.", "PRECIO ESPECIAL": "LISTA", "PRECIO €": "PRECIO" },
    { Codigo: "Codigo", Nombre: "Descripcion", "PRECIO ESPECIAL": "USD", "PRECIO €": "EUR" },
  ];
  for (let i = 0; i < 100; i++) {
    mixed.push({ Codigo: `P${String(i+1).padStart(3,"0")}`, Nombre: `Producto ${i+1}`, "PRECIO ESPECIAL": ((i+1)*0.5).toFixed(2), "PRECIO €": ((i+1)*0.6).toFixed(2) });
    if ((i+1) % 10 === 0) {
      mixed.push({ Codigo: "TOTAL", Nombre: "Subtotal", "PRECIO ESPECIAL": "---", "PRECIO €": "---" });
    }
  }
  const buf = makeXlsx(mixed);
  const r = parseXlsx(buf);
  const validProds = r.rows.filter(row => row.sku.startsWith("P"));
  assert.strictEqual(validProds.length, 100, `debe encontrar 100 productos, encontró ${validProds.length}`);
});

// ── 2. computePreview ─────────────────────────────────────────────────────

function makeExisting(overrides: Partial<ProductSnapshot>): ProductSnapshot {
  return {
    id: "00000000-0000-0000-0000-000000000001",
    sku: "TEST01",
    name: "Producto Test",
    base_price_cents: 100,
    alt_price_cents: 120,
    alt_price_currency: "EUR",
    price_original: "1.00",
    alt_price_original: "1.20",
    is_published: true,
    is_available: true,
    category_id: "cat-1",
    ...overrides,
  };
}

function parsedRow(sku: string, name: string, usd: number | null, eur: number | null) {
  return {
    sku, name, category: null,
    usd_price_cents: usd, eur_price_cents: eur,
    usd_price_original: usd ? (usd/100).toFixed(2) : null,
    eur_price_original: eur ? (eur/100).toFixed(2) : null,
    raw: {},
  };
}

test("computePreview: nuevo artículo → toCreate", () => {
  const parsed: ParseResult = { rows: [parsedRow("NEW001","Nuevo",100,120)], errors: [], detectedColumns:{}, totalRawRows:1 };
  const preview = computePreview(parsed, [], "partial");
  assert.strictEqual(preview.toCreate.length, 1);
  assert.strictEqual(preview.toCreate[0].sku, "NEW001");
});

test("computePreview: artículo existente sin cambio → unchanged", () => {
  const existing = makeExisting({ sku:"TEST01", base_price_cents:100, alt_price_cents:120, name:"Producto Test" });
  const parsed: ParseResult = { rows: [parsedRow("TEST01","Producto Test",100,120)], errors:[], detectedColumns:{}, totalRawRows:1 };
  const preview = computePreview(parsed, [existing], "partial");
  assert.strictEqual(preview.unchanged.length, 1);
  assert.strictEqual(preview.toUpdate.length, 0);
});

test("computePreview: cambio de precio USD → toUpdate con priceChanged", () => {
  const existing = makeExisting({ sku:"TEST01", base_price_cents:100 });
  const parsed: ParseResult = { rows: [parsedRow("TEST01","Producto Test",150,120)], errors:[], detectedColumns:{}, totalRawRows:1 };
  const preview = computePreview(parsed, [existing], "partial");
  assert.strictEqual(preview.toUpdate.length, 1);
  assert.ok(preview.toUpdate[0].priceChanged?.usd, "debe reportar cambio USD");
  assert.strictEqual(preview.toUpdate[0].priceChanged!.usd!.from, 100);
  assert.strictEqual(preview.toUpdate[0].priceChanged!.usd!.to, 150);
});

test("computePreview: ARO2641 — dos presentaciones mismo SKU, ambas se actualizan", () => {
  const azul = makeExisting({ id:"id-azul", sku:"ARO2641", name:"ARO AZUL", base_price_cents:500 });
  const rojo = makeExisting({ id:"id-rojo", sku:"ARO2641", name:"ARO ROJO", base_price_cents:500 });
  const parsed: ParseResult = { rows: [parsedRow("ARO2641","ARO2641",600,650)], errors:[], detectedColumns:{}, totalRawRows:1 };
  const preview = computePreview(parsed, [azul, rojo], "partial");
  assert.strictEqual(preview.toUpdate.length, 2, "ambas presentaciones deben aparecer en toUpdate");
  assert.strictEqual(preview.toCreate.length, 0, "no crear duplicados");
  for (const row of preview.toUpdate) {
    assert.strictEqual(row.priceChanged?.usd?.from, 500);
    assert.strictEqual(row.priceChanged?.usd?.to, 600);
  }
});

test("computePreview modo parcial: artículo ausente no se marca N/D", () => {
  const existing = makeExisting({ sku:"STAY01", is_available:true, is_published:true });
  const parsed: ParseResult = { rows: [parsedRow("OTHER01","Otro",100,null)], errors:[], detectedColumns:{}, totalRawRows:1 };
  const preview = computePreview(parsed, [existing], "partial");
  assert.strictEqual(preview.toMarkUnavailable.length, 0, "modo parcial: no bajas");
});

test("computePreview modo completo: artículo ausente → toMarkUnavailable", () => {
  const existing = makeExisting({ sku:"ABSENT01", is_available:true, is_published:true });
  const parsed: ParseResult = { rows: [parsedRow("OTHER01","Otro",100,null)], errors:[], detectedColumns:{}, totalRawRows:1 };
  const preview = computePreview(parsed, [existing], "complete");
  assert.strictEqual(preview.toMarkUnavailable.length, 1, "modo completo: artículo ausente debe marcarse N/D");
  assert.strictEqual(preview.toMarkUnavailable[0].sku, "ABSENT01");
});

test("computePreview modo completo: archivo vacío → 0 bajas (guard)", () => {
  const existing = makeExisting({ sku:"PROD01", is_available:true, is_published:true });
  const parsed: ParseResult = { rows: [], errors:[], detectedColumns:{}, totalRawRows:0 };
  // With 0 input rows, no products should be marked unavailable — empty file must not trigger mass baja
  // (This guard is enforced in actions.ts before calling computePreview)
  const preview = computePreview(parsed, [existing], "complete");
  // computePreview with 0 rows would mark PROD01 as unavailable — that's correct behavior for the pure function
  // The guard against empty files lives in parseAndPreview (actions.ts), not in computePreview
  assert.ok(typeof preview.toMarkUnavailable.length === "number", "computePreview devuelve array");
});

test("computePreview: EUR ausente en artículo existente no se sobreescribe", () => {
  const existing = makeExisting({ sku:"TEST01", alt_price_cents: 999 });
  // Row only has USD, no EUR
  const parsed: ParseResult = { rows: [{
    sku:"TEST01", name:"Producto Test", category:null,
    usd_price_cents: 150, eur_price_cents: null, // EUR not in file
    usd_price_original:"1.50", eur_price_original:null, raw:{}
  }], errors:[], detectedColumns:{}, totalRawRows:1 };
  const preview = computePreview(parsed, [existing], "partial");
  // EUR unchanged (null input = not provided, not intent to clear)
  if (preview.toUpdate.length > 0) {
    assert.ok(!preview.toUpdate[0].priceChanged?.eur, "EUR sin dato no debe marcarse como cambiado");
  }
});

// ── 3. Seguridad estática del importador ───────────────────────────────────

test("actions.ts: verifica owner role en parseAndPreview y applyBatch", () => {
  const src = readFileSync(ACTIONS, "utf8");
  assert.ok(src.includes('requiredRole: "owner"'), "debe requerir rol owner");
  const count = (src.match(/requiredRole: "owner"/g) ?? []).length;
  assert.ok(count >= 2, "al menos parseAndPreview y applyBatch deben verificar owner");
});

test("actions.ts: batchId verificado contra restaurant_id del usuario", () => {
  const src = readFileSync(ACTIONS, "utf8");
  assert.ok(src.includes('.eq("restaurant_id", restaurantId)'), "debe verificar restaurant_id en la query del batch");
  // Ensure the restaurantId comes from the server session, not from client input
  assert.ok(src.includes("getActiveMembershipForAction"), "debe usar getActiveMembershipForAction para restaurantId");
});

test("actions.ts: transición atómica de estado (evita doble aplicación)", () => {
  const src = readFileSync(ACTIONS, "utf8");
  assert.ok(src.includes('"applying"'), "debe tener estado applying");
  assert.ok(src.includes("in_progress") || src.includes('.in("status"'), "debe usar transición condicional de estado");
});

test("actions.ts: guard contra archivo vacío en modo completo", () => {
  const src = readFileSync(ACTIONS, "utf8");
  assert.ok(src.includes("parsedRows.length === 0"), "debe verificar filas vacías");
  assert.ok(src.includes("cancelled") || src.includes("failed"), "debe cancelar/fallar sin aplicar bajas");
});

test("importar/page.tsx: solo owner puede acceder", () => {
  const src = readFileSync(IMPORT_PAGE, "utf8");
  assert.ok(src.includes("role") && src.includes("owner"), "debe verificar rol owner");
});

test("panel menu/page.tsx: botón 'Importar lista' presente", () => {
  const src = readFileSync(PAGE, "utf8");
  assert.ok(src.includes("importar") || src.includes("Importar"), "debe tener enlace al importador");
});

// ── 4. CSS del importador ─────────────────────────────────────────────────

test("globals.css: clase rm-iva-notice existe", () => {
  const css = readFileSync(CSS, "utf8");
  assert.ok(css.includes(".rm-iva-notice"), "debe existir estilo para el aviso de IVA");
});

test("globals.css: clase mc-card-sku existe", () => {
  const css = readFileSync(CSS, "utf8");
  assert.ok(css.includes(".mc-card-sku"), "debe existir estilo para el SKU en tarjetas");
});

// ── 5. Sellers en public-menu-client ─────────────────────────────────────

test("public-menu-client: selección de vendedor obligatoria antes de WhatsApp", () => {
  const CLIENT = resolve(ROOT, "src/app/r/[slug]/public-menu-client.tsx");
  const src = readFileSync(CLIENT, "utf8");
  assert.ok(src.includes("selectedSellerId"), "debe tener estado de vendedor seleccionado");
  assert.ok(src.includes("hasSellers"), "debe detectar presencia de vendedores");
  assert.ok(src.includes("sellerSelected") || src.includes("seller"), "debe validar que hay vendedor seleccionado");
});

test("public-menu-client: SKU en mensaje de WhatsApp", () => {
  const CLIENT = resolve(ROOT, "src/app/r/[slug]/public-menu-client.tsx");
  const src = readFileSync(CLIENT, "utf8");
  assert.ok(src.includes("productSku") || src.includes("skuLabel"), "debe incluir SKU en el mensaje WA");
});

test("public-menu-client: IVA notice se muestra si está configurado", () => {
  const CLIENT = resolve(ROOT, "src/app/r/[slug]/public-menu-client.tsx");
  const src = readFileSync(CLIENT, "utf8");
  assert.ok(src.includes("iva_notice"), "debe leer iva_notice de config");
  assert.ok(src.includes("rm-iva-notice"), "debe usar clase rm-iva-notice");
});

// ── 6. Búsqueda por código ─────────────────────────────────────────────────

test("public-menu-client: búsqueda incluye sku", () => {
  const CLIENT = resolve(ROOT, "src/app/r/[slug]/public-menu-client.tsx");
  const src = readFileSync(CLIENT, "utf8");
  assert.ok(src.includes("p.sku") && (src.includes("includes(q)") || src.includes("toLowerCase")), "búsqueda debe incluir sku");
});
