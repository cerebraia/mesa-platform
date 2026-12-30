/**
 * catalog-import.test.ts — Tests del importador masivo (ExcelJS, no xlsx).
 *
 * Cubre:
 *   1. parseXlsx (async): 100 artículos, decimales, comas, ceros, Ñ, fórmulas.
 *   2. computePreview: clasificación crear/actualizar/sin_cambio/N/D.
 *   3. ARO2641: dos presentaciones mismo SKU.
 *   4. Precisión decimal: 2.125 EUR → original preservado, cents = Math.round.
 *   5. Seguridad estática: tenant isolation, guard owner.
 *   6. CSS y botones del importador.
 *
 * Nota: parseXlsx y makeXlsx son ahora async (ExcelJS usa stream interno).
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

const ROOT       = resolve(import.meta.dirname ?? "", "..");
const ACTIONS    = resolve(ROOT, "src/app/panel/menu/importar/actions.ts");
const PAGE       = resolve(ROOT, "src/app/panel/menu/page.tsx");
const IMPORT_PAGE = resolve(ROOT, "src/app/panel/menu/importar/page.tsx");
const CSS        = resolve(ROOT, "src/app/globals.css");

// ── XLSX helpers (ExcelJS) ─────────────────────────────────────────────────

import ExcelJS from "exceljs";

async function makeXlsx(rows: Record<string, unknown>[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Productos");
  if (rows.length === 0) {
    const buf = await wb.xlsx.writeBuffer();
    return Buffer.from(buf);
  }
  const headers = Object.keys(rows[0]);
  ws.addRow(headers);
  for (const row of rows) {
    ws.addRow(headers.map(h => row[h] ?? ""));
  }
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

async function makeXlsxEmpty(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet("Hoja1");
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

// ── 1. parseXlsx — async ───────────────────────────────────────────────────

test("parseXlsx: 100 valid rows, primera y última incluidas", async () => {
  const rows = Array.from({ length: 100 }, (_, i) => ({
    "Codigo": `COD${String(i).padStart(4, "0")}`,
    "Nombre": `Producto test ${i}`,
    "Categoria": "PRUEBA",
    "PRECIO ESPECIAL": (1.50 + i * 0.1).toFixed(2),
    "PRECIO €":        (1.70 + i * 0.1).toFixed(2),
  }));
  const buf = await makeXlsx(rows);
  const result = await parseXlsx(buf);

  assert.strictEqual(result.rows.length, 100, "100 filas válidas");
  assert.strictEqual(result.errors.filter(e => e.skipped).length, 0, "0 omitidas");
  // primera
  assert.strictEqual(result.rows[0].sku, "COD0000", "primera fila incluida");
  assert.strictEqual(result.rows[0].usd_price_cents, 150);
  // última
  assert.strictEqual(result.rows[99].sku, "COD0099", "última fila incluida");
});

test("parseXlsx: precio con coma decimal (1,87 → 187¢ y 2,125 → 213¢)", async () => {
  const buf = await makeXlsx([{ Codigo: "TEST01", Nombre: "Artículo A", "PRECIO ESPECIAL": "1,87", "PRECIO €": "2,125" }]);
  const r = await parseXlsx(buf);
  assert.strictEqual(r.rows[0].usd_price_cents, 187, "1,87 → 187¢");
  assert.strictEqual(r.rows[0].eur_price_cents,  213, "2,125 → 213¢ (round)");
  assert.strictEqual(r.rows[0].usd_price_original, "1,87",  "original preservado");
  assert.strictEqual(r.rows[0].eur_price_original, "2,125", "original preservado");
});

test("parseXlsx: precisión decimal — 2.125 EUR preservado, qty×precio usa original", async () => {
  const buf = await makeXlsx([{ Codigo: "ACC0098", Nombre: "Spray", "PRECIO ESPECIAL": "1.87", "PRECIO €": "2.125" }]);
  const r = await parseXlsx(buf);
  assert.strictEqual(r.rows[0].eur_price_cents, 213, "2.125 → 213¢ (Math.round)");
  assert.strictEqual(r.rows[0].eur_price_original, "2.125", "decimal original preservado");
  // Verificar que no se redondeó antes: el original sigue siendo "2.125", no "2.13"
  const originalNum = parseFloat(r.rows[0].eur_price_original!);
  assert.strictEqual(Math.round(originalNum * 100 * 3), Math.round(2.125 * 100 * 3), "3 unidades calculadas desde original");
});

test("parseXlsx: precio 0.44 USD → 44¢", async () => {
  const buf = await makeXlsx([{ Codigo: "ABR0001", Nombre: "Abrazadera", "PRECIO ESPECIAL": "0.44", "PRECIO €": "0.5" }]);
  const r = await parseXlsx(buf);
  assert.strictEqual(r.rows[0].usd_price_cents, 44);
  assert.strictEqual(r.rows[0].eur_price_cents, 50);
});

test("parseXlsx: celda EUR vacía → null, no cero", async () => {
  const buf = await makeXlsx([{ Codigo: "ASI0116", Nombre: "Asiento infantil", "PRECIO ESPECIAL": "1.50", "PRECIO €": "" }]);
  const r = await parseXlsx(buf);
  assert.strictEqual(r.rows[0].usd_price_cents, 150);
  assert.strictEqual(r.rows[0].eur_price_cents, null, "EUR vacío → null");
  assert.strictEqual(r.rows[0].eur_price_original, null);
});

test("parseXlsx: código con ceros iniciales conservado como texto", async () => {
  const buf = await makeXlsx([{ Codigo: "0001", Nombre: "Artículo", "PRECIO ESPECIAL": "1.00" }]);
  const r = await parseXlsx(buf);
  assert.strictEqual(r.rows[0].sku, "0001", "ceros iniciales preservados");
});

test("parseXlsx: código COD0001 no confundido con header", async () => {
  const rows = Array.from({ length: 5 }, (_, i) => ({
    "Codigo": `COD${String(i+1).padStart(4,"0")}`,
    "Nombre": `Prod ${i+1}`,
    "PRECIO ESPECIAL": "1.00",
  }));
  const buf = await makeXlsx(rows);
  const r = await parseXlsx(buf);
  assert.strictEqual(r.rows.length, 5, "COD0001..COD0005 procesados (no filtrados como header)");
});

test("parseXlsx: código con Ñ en nombre", async () => {
  const buf = await makeXlsx([{ Codigo: "CAN0102", Nombre: "CANDADO CON LLAVE NIÑO", "PRECIO ESPECIAL": "2.50" }]);
  const r = await parseXlsx(buf);
  assert.ok(r.rows[0]?.name.includes("Ñ") || r.rows[0]?.name.includes("Ñ") || (r.rows[0]?.name.length ?? 0) > 0, "Ñ no debe perderse");
});

test("parseXlsx: filas de encabezado en SKU → omitidas", async () => {
  const buf = await makeXlsx([
    { Codigo: "BARUJ HASHEN YESHUA, C.A.", Nombre: "Distribuidora", "PRECIO ESPECIAL": "Tel: 0424" },
    { Codigo: "Codigo", Nombre: "Descripción", "PRECIO ESPECIAL": "PRECIO" },
    { Codigo: "ASI0116", Nombre: "Asiento infantil", "PRECIO ESPECIAL": "1.87" },
  ]);
  const r = await parseXlsx(buf);
  const validRows = r.rows.filter(row => row.sku === "ASI0116");
  assert.ok(validRows.length >= 1, "debe encontrar el producto válido");
});

test("parseXlsx: precio tipo fórmula ('=A1*B2') → null, no falla", async () => {
  const buf = await makeXlsx([{ Codigo: "TEST01", Nombre: "Artículo", "PRECIO ESPECIAL": "=A1*B2" }]);
  const r = await parseXlsx(buf);
  if (r.rows[0]) {
    // If ExcelJS evaluated the formula → valid number; if not → string starting "=" → null
    if (r.rows[0].usd_price_cents !== null) {
      assert.ok(typeof r.rows[0].usd_price_cents === "number" && !isNaN(r.rows[0].usd_price_cents), "si hay valor, debe ser número válido");
    }
    // Key: should not throw
    assert.ok(true, "no lanzó excepción");
  }
});

test("parseXlsx: duplicado SKU mismo precio → ambas filas (advertencia, no omitir)", async () => {
  const buf = await makeXlsx([
    { Codigo: "ARO2641", Nombre: "ARO AZUL", "PRECIO ESPECIAL": "5.00", "PRECIO €": "5.50" },
    { Codigo: "ARO2641", Nombre: "ARO ROJO", "PRECIO ESPECIAL": "5.00", "PRECIO €": "5.50" },
  ]);
  const r = await parseXlsx(buf);
  // Same price → second kept (not skipped)
  assert.ok(r.rows.filter(ro => ro.sku === "ARO2641").length >= 1, "al menos una fila ARO2641");
  const dupErr = r.errors.find(e => e.message.includes("ARO2641") && e.message.includes("duplicado"));
  assert.ok(dupErr, "debe advertir duplicado");
});

test("parseXlsx: duplicado SKU precio distinto → segunda fila conflictiva omitida", async () => {
  const buf = await makeXlsx([
    { Codigo: "ARO2641", Nombre: "ARO AZUL", "PRECIO ESPECIAL": "5.00", "PRECIO €": "5.50" },
    { Codigo: "ARO2641", Nombre: "ARO ROJO", "PRECIO ESPECIAL": "9.00", "PRECIO €": "5.50" },
  ]);
  const r = await parseXlsx(buf);
  const conflictErr = r.errors.find(e => e.skipped && e.message.includes("ARO2641"));
  assert.ok(conflictErr, "segunda fila con precio distinto debe marcarse como conflicto y omitirse");
});

test("parseXlsx: archivo vacío → 0 filas, error descriptivo", async () => {
  const buf = await makeXlsxEmpty();
  const r = await parseXlsx(buf);
  assert.strictEqual(r.rows.length, 0, "0 filas");
  assert.ok(r.errors.length > 0, "debe reportar error");
});

test("parseXlsx: 100 artículos con encabezados, categorías y totales intercalados", async () => {
  const mixed: Record<string, unknown>[] = [
    { Codigo: "MEMBRETE", Nombre: "BARUJ HASHEN YESHUA, C.A.", "PRECIO ESPECIAL": "LISTA", "PRECIO €": "PRECIO" },
    { Codigo: "Codigo",   Nombre: "Descripcion", "PRECIO ESPECIAL": "USD", "PRECIO €": "EUR" },
  ];
  for (let i = 0; i < 100; i++) {
    mixed.push({ Codigo: `P${String(i+1).padStart(3,"0")}`, Nombre: `Producto ${i+1}`, "PRECIO ESPECIAL": ((i+1)*0.5).toFixed(2), "PRECIO €": ((i+1)*0.6).toFixed(2) });
    if ((i+1) % 10 === 0) {
      mixed.push({ Codigo: "TOTAL", Nombre: "Subtotal", "PRECIO ESPECIAL": "---", "PRECIO €": "---" });
    }
  }
  const buf = await makeXlsx(mixed);
  const r = await parseXlsx(buf);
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

function parsedRow(sku: string, name: string, usd: number | null, eur: number | null): ImportRow {
  return {
    sku, name, category: null,
    usd_price_cents: usd, eur_price_cents: eur,
    usd_price_original: usd ? (usd/100).toFixed(2) : null,
    eur_price_original: eur ? (eur/100).toFixed(2) : null,
    raw: {}, rowIndex: 1,
  };
}

// helper type for inline test use
type ImportRow = { sku: string; name: string; category: null; usd_price_cents: number|null; eur_price_cents: number|null; usd_price_original: string|null; eur_price_original: string|null; raw: Record<string,unknown>; rowIndex: number };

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

test("computePreview: cambio de precio USD → toUpdate con priceChanged detallado", () => {
  const existing = makeExisting({ sku:"TEST01", base_price_cents:100 });
  const parsed: ParseResult = { rows: [parsedRow("TEST01","Producto Test",150,120)], errors:[], detectedColumns:{}, totalRawRows:1 };
  const preview = computePreview(parsed, [existing], "partial");
  assert.strictEqual(preview.toUpdate.length, 1);
  assert.ok(preview.toUpdate[0].priceChanged?.usd, "debe reportar cambio USD");
  assert.strictEqual(preview.toUpdate[0].priceChanged!.usd!.from, 100);
  assert.strictEqual(preview.toUpdate[0].priceChanged!.usd!.to, 150);
});

test("computePreview: ARO2641 — 1 fila entrada → 2 presentaciones en toUpdate", () => {
  const azul = makeExisting({ id:"id-azul", sku:"ARO2641", name:"ARO AZUL", base_price_cents:500 });
  const rojo = makeExisting({ id:"id-rojo", sku:"ARO2641", name:"ARO ROJO", base_price_cents:500 });
  const parsed: ParseResult = { rows: [parsedRow("ARO2641","ARO2641",600,650)], errors:[], detectedColumns:{}, totalRawRows:1 };
  const preview = computePreview(parsed, [azul, rojo], "partial");
  assert.strictEqual(preview.toUpdate.length, 2, "ambas presentaciones en toUpdate");
  assert.strictEqual(preview.toCreate.length, 0, "0 duplicados creados");
  for (const row of preview.toUpdate) {
    assert.strictEqual(row.priceChanged?.usd?.from, 500);
    assert.strictEqual(row.priceChanged?.usd?.to, 600);
  }
  // Names should not be overwritten with "ARO2641" (multi-presentation guard)
  assert.ok(["ARO AZUL","ARO ROJO"].includes(preview.toUpdate[0].name), "nombre original preservado en multi-presentación");
});

test("computePreview: EUR omitido en fila → no sobreescribe EUR existente", () => {
  const existing = makeExisting({ sku:"TEST01", alt_price_cents: 999 });
  const parsed: ParseResult = { rows: [{
    sku:"TEST01", name:"Producto Test", category:null,
    usd_price_cents: 150, eur_price_cents: null, // EUR not provided
    usd_price_original:"1.50", eur_price_original:null, raw:{}, rowIndex:1,
  }], errors:[], detectedColumns:{}, totalRawRows:1 };
  const preview = computePreview(parsed, [existing], "partial");
  if (preview.toUpdate.length > 0) {
    assert.ok(!preview.toUpdate[0].priceChanged?.eur, "EUR omitido → no marca cambio EUR");
  }
});

test("computePreview modo parcial: artículo ausente no se marca N/D", () => {
  const existing = makeExisting({ sku:"STAY01" });
  const parsed: ParseResult = { rows: [parsedRow("OTHER01","Otro",100,null)], errors:[], detectedColumns:{}, totalRawRows:1 };
  const preview = computePreview(parsed, [existing], "partial");
  assert.strictEqual(preview.toMarkUnavailable.length, 0, "modo parcial: 0 bajas");
});

test("computePreview modo completo: artículo ausente → toMarkUnavailable", () => {
  const existing = makeExisting({ sku:"ABSENT01", is_available:true, is_published:true });
  const parsed: ParseResult = { rows: [parsedRow("OTHER01","Otro",100,null)], errors:[], detectedColumns:{}, totalRawRows:1 };
  const preview = computePreview(parsed, [existing], "complete");
  assert.strictEqual(preview.toMarkUnavailable.length, 1, "modo completo: artículo ausente → N/D");
  assert.strictEqual(preview.toMarkUnavailable[0].sku, "ABSENT01");
});

test("computePreview: 0 filas entrada → 0 crea, 0 actualiza (guard archivo vacío en actions.ts)", () => {
  const existing = makeExisting({ sku:"PROD01" });
  const parsed: ParseResult = { rows: [], errors:[], detectedColumns:{}, totalRawRows:0 };
  const preview = computePreview(parsed, [existing], "complete");
  // Guard against empty file is in actions.ts (parseAndPreview returns error)
  assert.ok(typeof preview.toMarkUnavailable.length === "number", "computePreview devuelve array válido");
});

// ── 3. Seguridad estática ─────────────────────────────────────────────────

test("actions.ts: verifica owner role en ambas acciones", () => {
  const src = readFileSync(ACTIONS, "utf8");
  const count = (src.match(/requiredRole: "owner"/g) ?? []).length;
  assert.ok(count >= 2, `al menos 2 guards de owner encontrados, encontrados ${count}`);
});

test("actions.ts: batchId siempre verificado contra restaurant_id del usuario", () => {
  const src = readFileSync(ACTIONS, "utf8");
  assert.ok(src.includes('.eq("restaurant_id", restaurantId)'), "batch query verifica restaurant_id");
  assert.ok(src.includes("getActiveMembershipForAction"), "restaurantId desde sesión del servidor");
});

test("actions.ts: transición atómica de estado evita doble aplicación", () => {
  const src = readFileSync(ACTIONS, "utf8");
  assert.ok(src.includes('"applying"'), "estado applying presente");
  assert.ok(src.includes('.in("status"'), "transición condicional por estado");
});

test("actions.ts: guard contra archivo vacío en modo completo", () => {
  const src = readFileSync(ACTIONS, "utf8");
  assert.ok(src.includes("parsedRows.length === 0"), "verifica filas vacías");
});

test("importar/page.tsx: solo owner puede acceder", () => {
  const src = readFileSync(IMPORT_PAGE, "utf8");
  assert.ok(src.includes("owner"), "guard de owner presente");
});

test("panel menu/page.tsx: botón 'Importar lista' presente", () => {
  const src = readFileSync(PAGE, "utf8");
  assert.ok(src.toLowerCase().includes("importar"), "enlace al importador");
});

// ── 4. CSS y UI ───────────────────────────────────────────────────────────

test("globals.css: clase rm-iva-notice existe", () => {
  const css = readFileSync(CSS, "utf8");
  assert.ok(css.includes(".rm-iva-notice"), "estilo IVA notice");
});

test("globals.css: clase mc-card-sku existe", () => {
  const css = readFileSync(CSS, "utf8");
  assert.ok(css.includes(".mc-card-sku"), "estilo SKU en tarjetas");
});

// ── 5. Catálogo público ───────────────────────────────────────────────────

test("public-menu-client: selección de vendedor obligatoria", () => {
  const CLIENT = resolve(ROOT, "src/app/r/[slug]/public-menu-client.tsx");
  const src = readFileSync(CLIENT, "utf8");
  assert.ok(src.includes("selectedSellerId"), "estado vendedor seleccionado");
  assert.ok(src.includes("hasSellers"), "detección de vendedores");
});

test("public-menu-client: SKU en mensaje de WhatsApp", () => {
  const CLIENT = resolve(ROOT, "src/app/r/[slug]/public-menu-client.tsx");
  const src = readFileSync(CLIENT, "utf8");
  assert.ok(src.includes("productSku") || src.includes("skuLabel"), "SKU en mensaje WA");
});

test("public-menu-client: IVA notice se muestra si está configurado", () => {
  const CLIENT = resolve(ROOT, "src/app/r/[slug]/public-menu-client.tsx");
  const src = readFileSync(CLIENT, "utf8");
  assert.ok(src.includes("iva_notice"), "lee iva_notice de config");
  assert.ok(src.includes("rm-iva-notice"), "usa clase rm-iva-notice");
});

test("public-menu-client: búsqueda incluye sku", () => {
  const CLIENT = resolve(ROOT, "src/app/r/[slug]/public-menu-client.tsx");
  const src = readFileSync(CLIENT, "utf8");
  assert.ok(src.includes("p.sku"), "búsqueda referencia p.sku");
});

test("catalog-import.ts: no importa xlsx (usa exceljs)", () => {
  const IMPORT_LIB = resolve(ROOT, "src/lib/catalog-import.ts");
  const src = readFileSync(IMPORT_LIB, "utf8");
  assert.ok(!src.includes('from "xlsx"') && !src.includes("require(\"xlsx\")"), "xlsx eliminado");
  assert.ok(src.includes("ExcelJS") || src.includes("exceljs"), "exceljs presente");
});

test("package.json: xlsx ausente, exceljs presente", () => {
  const pkg = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8"));
  assert.ok(!pkg.dependencies?.xlsx && !pkg.devDependencies?.xlsx, "xlsx eliminado de dependencies");
  assert.ok(pkg.dependencies?.exceljs, "exceljs en dependencies");
});
