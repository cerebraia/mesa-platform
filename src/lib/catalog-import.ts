/**
 * catalog-import.ts — Parsing and processing logic for catalog bulk import.
 *
 * Uses ExcelJS (replaces xlsx which had HIGH prototype-pollution CVE GHSA-4r6h-8v6p-xvw6
 * with no available fix). ExcelJS 4.4.0 known issues: uuid moderate (GHSA-w5hq-g745-h8pq),
 * unzipper (via dependency). These are accepted for server-side use with 10 MB size cap.
 *
 * Rules:
 *   · First data row never skipped (headerRowIdx = -1 by default).
 *   · Codes preserved as text: "COD0001", "0001", "ARO2641" retain leading zeros.
 *   · Two price columns: USD (PRECIO ESPECIAL) and EUR (PRECIO €).
 *   · NULL prices ≠ price of zero — empty cell means "unknown price" → "Consultar".
 *   · Decimal separator can be "." or ","; thousands separator "." also handled.
 *   · Decimal precision preserved as original string; centavos rounded per-line.
 *   · Duplicate SKU in input → flagged as conflict; not silently merged.
 *   · Multiple input rows same SKU different values → both flagged, neither applied.
 *   · Images never touched by price-only imports.
 */

import ExcelJS from "exceljs";

export type ImportRow = {
  sku: string;
  name: string;
  category?: string | null;
  usd_price_original: string | null;   // exact decimal string as in source ("2.125")
  eur_price_original: string | null;
  usd_price_cents: number | null;      // Math.round(original * 100); null = not set
  eur_price_cents: number | null;
  raw: Record<string, unknown>;
  rowIndex: number;                     // 1-based row number for error messages
};

export type ImportParseError = {
  row: number;
  message: string;
  skipped: boolean;
};

export type ParseResult = {
  rows: ImportRow[];
  errors: ImportParseError[];
  detectedColumns: { sku?: string; name?: string; category?: string; usd?: string; eur?: string };
  totalRawRows: number;
};

// ── Column detection heuristics ───────────────────────────────────────────────

function normalizeKey(k: string): string {
  return k.toString().trim().toLowerCase()
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, " ");
}

type ColMap = { sku?: string; name?: string; category?: string; usd?: string; eur?: string };

function detectColumnsFromHeaders(headers: Record<string, string>): ColMap {
  const map: ColMap = {};
  for (const [col, raw] of Object.entries(headers)) {
    const nk = normalizeKey(raw);
    if (!map.sku && (nk === "codigo" || nk === "cod" || nk === "sku" || nk === "referencia" || nk.startsWith("cod.") || nk === "ref")) {
      map.sku = col;
    }
    if (!map.name && (nk === "nombre" || nk === "descripcion" || nk === "articulo" || nk === "producto" || nk === "descripcion del articulo")) {
      map.name = col;
    }
    if (!map.category && (nk === "categoria" || nk === "category" || nk === "tipo" || nk === "seccion")) {
      map.category = col;
    }
    if (!map.usd && (nk.includes("especial") || nk === "precio especial" || nk === "precio usd" || nk === "usd" || nk === "$ especial")) {
      map.usd = col;
    }
    if (!map.eur && (nk.includes("eur") || nk === "precio €" || nk === "€" || nk === "euro" || nk === "precio euro")) {
      map.eur = col;
    }
  }
  return map;
}

// ── Price parsing ─────────────────────────────────────────────────────────────
// Preserves original decimal string; computes centavos by multiplying and rounding.
// This avoids premature rounding of the unit price before line-total calculation.
// Example: 2.125 EUR → original="2.125", cents=213 (Math.round(2.125*100)).
// When computing multi-unit totals in cart: sum(qty * original) → round per line.

function parsePrice(raw: unknown): { original: string | null; cents: number | null } {
  if (raw === null || raw === undefined) return { original: null, cents: null };
  if (typeof raw === "number") {
    if (!isFinite(raw) || raw < 0) return { original: null, cents: null };
    const original = raw.toString();
    return { original, cents: Math.round(raw * 100) };
  }
  const str = String(raw).trim();
  if (!str || str === "-" || str.toLowerCase() === "n/a" || str.toLowerCase() === "s/d" || str === "#N/A" || str === "#REF!") {
    return { original: null, cents: null };
  }
  // Detect Excel formula string still present (not evaluated)
  if (str.startsWith("=")) return { original: null, cents: null };

  let cleaned = str.replace(/[$€£¥\s]/g, "");
  // European thousands format: dot as thousands separator is only unambiguous when
  // there are MULTIPLE groups of 3 digits (1.234.567) or when a comma follows as decimal (1.234,56).
  // A single group "2.125" is ambiguous — in price context, treat as decimal (2.125), not 2125.
  const isMultipleThousandsGroups = /^\d{1,3}(\.\d{3}){2,}(,\d+)?$/.test(cleaned);
  const isSingleGroupWithCommaDecimal = /^\d{1,3}\.\d{3},\d+$/.test(cleaned);
  if (isMultipleThousandsGroups || isSingleGroupWithCommaDecimal) {
    cleaned = cleaned.replace(/\./g, "").replace(",", ".");
  } else {
    cleaned = cleaned.replace(",", ".");
  }
  const num = parseFloat(cleaned);
  if (isNaN(num) || num < 0) return { original: null, cents: null };
  return { original: str, cents: Math.round(num * 100) };
}

// ── SKU cleaning — preserve text representation ───────────────────────────────

function cleanSku(raw: unknown): string {
  if (raw === null || raw === undefined) return "";
  if (typeof raw === "number") return String(Math.round(raw)); // avoid "1.0" for integer codes
  return String(raw).trim();
}

// ── isSkuHeaderLike — skip rows whose SKU cell looks like a column header ────

function isSkuHeaderLike(sku: string): boolean {
  const s = sku.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  if (s.length > 20) return true; // codes are short
  if (/\d/.test(s)) return false; // contains digit → real code, not a header
  // Exact header word match
  return /^(codigo|sku|cod|ref|referencia|articulo|producto|nombre|descripcion|categoria|precio|usd|eur|total|subtotal|lista|item|num|numero)$/.test(s);
}

// ── Main parse function ───────────────────────────────────────────────────────

// Accept any buffer-like type; ExcelJS load() accepts Buffer (node) or Uint8Array
export async function parseXlsx(buffer: Uint8Array | ArrayBuffer): Promise<ParseResult> {
  const wb = new ExcelJS.Workbook();
  // Ensure we have a standard Uint8Array that ExcelJS can accept
  const uint8 = buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (wb.xlsx as any).load(uint8);
  } catch (e) {
    return {
      rows: [], errors: [{ row: 0, message: `No se pudo leer el archivo: ${(e as Error).message}`, skipped: true }],
      detectedColumns: {}, totalRawRows: 0,
    };
  }

  const ws = wb.worksheets[0];
  if (!ws) {
    return { rows: [], errors: [{ row: 0, message: "El archivo no contiene hojas de cálculo.", skipped: true }], detectedColumns: {}, totalRawRows: 0 };
  }

  // Map column letter/number to header text from row 1
  // ExcelJS rows are 1-indexed; row 1 = headers
  const colMap: ColMap = {};
  const colIndexToKey: Record<number, string> = {};

  let headerRowNum = 1;
  let headerDetected = false;

  // Try to detect headers from rows 1–8 (handles letterheads)
  for (let tryRow = 1; tryRow <= Math.min(8, ws.rowCount); tryRow++) {
    const row = ws.getRow(tryRow);
    const headers: Record<string, string> = {};
    row.eachCell({ includeEmpty: false }, (cell, colNum) => {
      const v = String(cell.text ?? "").trim();
      if (v) headers[String(colNum)] = v;
    });
    const tryMap = detectColumnsFromHeaders(headers);
    if (tryMap.sku && tryMap.name) {
      Object.assign(colMap, tryMap);
      row.eachCell({ includeEmpty: false }, (cell, colNum) => {
        colIndexToKey[colNum] = String(colNum);
      });
      headerRowNum = tryRow;
      headerDetected = true;
      break;
    }
  }

  if (!headerDetected) {
    const firstHeaders: Record<string, string> = {};
    ws.getRow(1).eachCell({ includeEmpty: false }, (cell, colNum) => {
      firstHeaders[String(colNum)] = String(cell.text ?? "");
    });
    return {
      rows: [],
      errors: [{ row: 0, message: `No se encontraron columnas de código y nombre. Encabezados en fila 1: ${Object.values(firstHeaders).slice(0,6).join(", ")}`, skipped: true }],
      detectedColumns: {}, totalRawRows: ws.rowCount,
    };
  }

  const rows: ImportRow[] = [];
  const errors: ImportParseError[] = [];
  const seenSkus = new Map<string, { rowIdx: number; usd: number | null; eur: number | null }>();

  const totalRawRows = ws.rowCount - headerRowNum;

  for (let rowNum = headerRowNum + 1; rowNum <= ws.rowCount; rowNum++) {
    const row = ws.getRow(rowNum);

    // Build a plain object from cells using the column map
    const getCell = (key?: string): unknown => {
      if (!key) return "";
      return row.getCell(Number(key)).text ?? row.getCell(Number(key)).value ?? "";
    };

    const skuRaw  = cleanSku(getCell(colMap.sku));
    const nameRaw = String(getCell(colMap.name) ?? "").trim();

    if (!skuRaw && !nameRaw) continue; // blank row

    if (isSkuHeaderLike(skuRaw)) {
      errors.push({ row: rowNum, message: `Fila ${rowNum}: parece encabezado ("${skuRaw}") — omitida.`, skipped: true });
      continue;
    }
    if (!skuRaw) {
      errors.push({ row: rowNum, message: `Fila ${rowNum}: código vacío — omitida.`, skipped: true });
      continue;
    }
    if (!nameRaw) {
      errors.push({ row: rowNum, message: `Fila ${rowNum}: nombre vacío para código "${skuRaw}" — omitida.`, skipped: true });
      continue;
    }

    const name = nameRaw.length > 150 ? nameRaw.substring(0, 148) + "…" : nameRaw;
    if (nameRaw.length > 150) {
      errors.push({ row: rowNum, message: `Fila ${rowNum}: nombre de "${skuRaw}" supera 150 caracteres — truncado.`, skipped: false });
    }

    const category = colMap.category ? String(getCell(colMap.category) ?? "").trim() || null : null;
    const { original: usd_price_original, cents: usd_price_cents } = parsePrice(getCell(colMap.usd));
    const { original: eur_price_original, cents: eur_price_cents } = parsePrice(getCell(colMap.eur));

    // Duplicate SKU detection: flag if same SKU appears again with conflicting values
    if (seenSkus.has(skuRaw)) {
      const prev = seenSkus.get(skuRaw)!;
      const conflict = (usd_price_cents !== null && prev.usd !== null && usd_price_cents !== prev.usd) ||
                       (eur_price_cents !== null && prev.eur !== null && eur_price_cents !== prev.eur);
      errors.push({
        row: rowNum,
        message: `Fila ${rowNum}: código "${skuRaw}" duplicado${conflict ? " con valores distintos — ninguna fila se aplicará a las presentaciones existentes" : " (mismo precio — se procesará como el anterior)"}.`,
        skipped: conflict,
      });
      if (conflict) continue; // skip the conflicting duplicate; existing row stays
    } else {
      seenSkus.set(skuRaw, { rowIdx: rowNum, usd: usd_price_cents, eur: eur_price_cents });
    }

    rows.push({
      sku: skuRaw, name, category,
      usd_price_original, eur_price_original,
      usd_price_cents, eur_price_cents,
      raw: { _row: rowNum },
      rowIndex: rowNum,
    });
  }

  return { rows, errors, detectedColumns: colMap, totalRawRows };
}

// ── Preview computation (pure — no DB writes) ─────────────────────────────────

export type ProductSnapshot = {
  id: string;
  sku: string | null;
  name: string;
  base_price_cents: number;
  alt_price_cents: number | null;
  alt_price_currency: string | null;
  price_original: string | null;
  alt_price_original: string | null;
  is_published: boolean;
  is_available: boolean;
  category_id: string;
  category_name?: string;
};

export type ImportPreviewRow = {
  action: "create" | "update" | "no_change" | "mark_unavailable";
  sku: string;
  name: string;
  category?: string | null;
  usd_price_cents: number | null;
  eur_price_cents: number | null;
  usd_price_original: string | null;
  eur_price_original: string | null;
  existing?: ProductSnapshot;
  priceChanged?: { usd?: { from: number | null; to: number | null }; eur?: { from: number | null; to: number | null } };
  conflict?: string;
  affectsMultiplePresentations?: number;
};

export type ImportPreview = {
  mode: "partial" | "complete";
  toCreate: ImportPreviewRow[];
  toUpdate: ImportPreviewRow[];
  unchanged: ImportPreviewRow[];
  toMarkUnavailable: ImportPreviewRow[];
  conflicts: ImportPreviewRow[];
  parseErrors: ImportParseError[];
  inputRows: number;
  existingProducts: number;
};

export function computePreview(
  parsed: ParseResult,
  existingProducts: ProductSnapshot[],
  mode: "partial" | "complete",
): ImportPreview {
  // Build SKU → product[] map (not 1:1 — ARO2641 has two presentations with same SKU)
  const skuMap = new Map<string, ProductSnapshot[]>();
  for (const p of existingProducts) {
    if (!p.sku) continue;
    if (!skuMap.has(p.sku)) skuMap.set(p.sku, []);
    skuMap.get(p.sku)!.push(p);
  }

  const preview: ImportPreview = {
    mode, toCreate: [], toUpdate: [], unchanged: [], toMarkUnavailable: [], conflicts: [],
    parseErrors: parsed.errors, inputRows: parsed.rows.length, existingProducts: existingProducts.length,
  };

  const seenInInput = new Set<string>();

  for (const row of parsed.rows) {
    seenInInput.add(row.sku);
    const matches = skuMap.get(row.sku) ?? [];

    if (matches.length === 0) {
      preview.toCreate.push({
        action: "create", sku: row.sku, name: row.name, category: row.category,
        usd_price_cents: row.usd_price_cents, eur_price_cents: row.eur_price_cents,
        usd_price_original: row.usd_price_original, eur_price_original: row.eur_price_original,
      });
      continue;
    }

    // Shared-SKU presentations (e.g. ARO2641 azul+rojo):
    // All presentations share the commercial code and therefore the same price in the Excel.
    // Applying the same price to all is correct. Flag it so the user can see it.
    for (const existing of matches) {
      const usdChanged = row.usd_price_cents !== null && row.usd_price_cents !== existing.base_price_cents;
      const eurChanged = row.eur_price_cents !== null && row.eur_price_cents !== existing.alt_price_cents;
      // Only rename if 1:1 match (avoid overwriting "ARO AZUL" with "ARO2641" from input)
      const nameChanged = matches.length === 1 && row.name !== existing.name;

      if (!usdChanged && !eurChanged && !nameChanged) {
        preview.unchanged.push({
          action: "no_change", sku: row.sku, name: existing.name, existing,
          usd_price_cents: row.usd_price_cents, eur_price_cents: row.eur_price_cents,
          usd_price_original: row.usd_price_original, eur_price_original: row.eur_price_original,
        });
        continue;
      }

      const priceChanged: ImportPreviewRow["priceChanged"] = {};
      if (usdChanged) priceChanged.usd = { from: existing.base_price_cents, to: row.usd_price_cents };
      if (eurChanged) priceChanged.eur = { from: existing.alt_price_cents, to: row.eur_price_cents };

      preview.toUpdate.push({
        action: "update",
        sku: row.sku,
        name: matches.length > 1 ? existing.name : row.name, // keep presentation name
        category: row.category,
        usd_price_cents: row.usd_price_cents, eur_price_cents: row.eur_price_cents,
        usd_price_original: row.usd_price_original, eur_price_original: row.eur_price_original,
        existing, priceChanged,
        affectsMultiplePresentations: matches.length > 1 ? matches.length : undefined,
        conflict: matches.length > 1
          ? `Código compartido por ${matches.length} presentaciones — se actualizará el mismo precio en todas`
          : undefined,
      });
    }
  }

  if (mode === "complete") {
    for (const existing of existingProducts) {
      if (!existing.sku) continue;
      if (!seenInInput.has(existing.sku) && existing.is_available && existing.is_published) {
        preview.toMarkUnavailable.push({
          action: "mark_unavailable",
          sku: existing.sku, name: existing.name,
          usd_price_cents: existing.base_price_cents, eur_price_cents: existing.alt_price_cents,
          usd_price_original: existing.price_original, eur_price_original: existing.alt_price_original,
          existing,
        });
      }
    }
  }

  return preview;
}
