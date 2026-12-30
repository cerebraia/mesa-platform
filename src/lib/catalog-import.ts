/**
 * catalog-import.ts — Parsing and processing logic for catalog bulk import.
 *
 * Parses an XLSX file exported by the owner, maps columns to our schema,
 * and returns a preview of changes before any DB writes happen.
 *
 * Rules:
 *   · Skips header rows, blank rows, totals, letterheads, formulas.
 *   · Preserves SKU codes as text (zeros, Ñ, special chars).
 *   · Two price columns: USD (PRECIO ESPECIAL) and EUR (PRECIO €).
 *   · NULL prices ≠ price of zero — empty cell means "unknown price".
 *   · Decimal separator can be "." or ",".
 *   · Duplicate SKU in input → flagged as a conflict.
 */

import * as XLSX from "xlsx";

export type ImportRow = {
  sku: string;
  name: string;
  category?: string | null;
  usd_price_original: string | null;   // decimal string as written
  eur_price_original: string | null;
  usd_price_cents: number | null;      // rounded; null = not set
  eur_price_cents: number | null;
  raw: Record<string, unknown>;        // original row for debugging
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

// ── Column detection heuristics ──────────────────────────────────────────────

function normalizeKey(k: string): string {
  return k.toString().trim().toLowerCase()
    .normalize("NFD").replace(/[̀-ͯ]/g, "")  // remove accents
    .replace(/\s+/g, " ");
}

type ColMap = { sku?: string; name?: string; category?: string; usd?: string; eur?: string };

function detectColumns(headerRow: Record<string, unknown>): ColMap {
  const map: ColMap = {};
  for (const key of Object.keys(headerRow)) {
    const nk = normalizeKey(key);
    if (!map.sku && (nk.includes("cod") || nk === "sku" || nk.includes("ref"))) {
      map.sku = key;
    }
    if (!map.name && (nk === "nombre" || nk === "descripcion" || nk === "articulo" || nk === "producto" || nk.includes("nombre"))) {
      map.name = key;
    }
    if (!map.category && (nk === "categoria" || nk === "category" || nk === "tipo")) {
      map.category = key;
    }
    if (!map.usd && (nk.includes("especial") || nk === "precio usd" || nk === "usd" || nk.includes("precio especial") || nk.includes("$ especial"))) {
      map.usd = key;
    }
    if (!map.eur && (nk.includes("eur") || nk === "precio €" || nk.includes("euro") || nk === "€")) {
      map.eur = key;
    }
  }
  return map;
}

// ── Price parsing ─────────────────────────────────────────────────────────────

function parsePrice(raw: unknown): { original: string | null; cents: number | null } {
  if (raw === null || raw === undefined || raw === "") return { original: null, cents: null };

  // Detect Excel formula results (they arrive as the computed value already)
  const str = String(raw).trim();
  if (!str || str === "-" || str.toLowerCase() === "n/a" || str.toLowerCase() === "s/d") {
    return { original: null, cents: null };
  }

  // Strip currency symbols and thousands separators
  let cleaned = str.replace(/[$€£¥\s]/g, "");
  // Handle comma as decimal separator (1.234,56 → 1234.56)
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(cleaned)) {
    cleaned = cleaned.replace(/\./g, "").replace(",", ".");
  } else {
    cleaned = cleaned.replace(",", ".");
  }

  const num = parseFloat(cleaned);
  if (isNaN(num) || num < 0) return { original: null, cents: null };

  // Round each line to cents (not truncate)
  const cents = Math.round(num * 100);
  return { original: str, cents };
}

// ── SKU normalization ─────────────────────────────────────────────────────────

function cleanSku(raw: unknown): string {
  if (raw === null || raw === undefined) return "";
  // Preserve text representation: leading zeros, Ñ, etc.
  return String(raw).trim();
}

// ── isHeaderLike — detects title/letterhead rows ─────────────────────────────

function isHeaderLike(row: Record<string, unknown>, skuCol: string): boolean {
  const v = row[skuCol];
  if (v === null || v === undefined || v === "") return true;
  const s = String(v).trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  // Typical header words that shouldn't be imported as products
  if (/^(cod|sku|ref|art|item|num|desc|nom|cat|precio|price|usd|eur|total|lista|existencia|stock|disponib)/.test(s)) return true;
  if (s.length > 30) return true; // codes are short; long values are likely names in wrong column
  return false;
}

// ── Main parse function ───────────────────────────────────────────────────────

export function parseXlsx(buffer: Buffer): ParseResult {
  const wb = XLSX.read(buffer, { type: "buffer", cellText: true, cellDates: false, raw: false });
  const ws = wb.Sheets[wb.SheetNames[0]];

  // Convert to JSON with header detection
  const rawRows = XLSX.utils.sheet_to_json(ws, {
    defval: "",
    raw: false,          // values as formatted strings, not raw numbers
    blankrows: false,
  }) as Record<string, unknown>[];

  const totalRawRows = rawRows.length;

  if (rawRows.length === 0) {
    return { rows: [], errors: [{ row: 0, message: "El archivo está vacío o no tiene datos tabulares.", skipped: true }], detectedColumns: {} as ColMap, totalRawRows: 0 };
  }

  // Try to detect columns from first row
  const colMap = detectColumns(rawRows[0]);

  // Find the actual header row (sometimes the Excel has a letterhead/logo in row 1)
  let headerRowIdx = 0;
  if (!colMap.sku || !colMap.name) {
    for (let i = 1; i < Math.min(rawRows.length, 10); i++) {
      const tryMap = detectColumns(rawRows[i]);
      if (tryMap.sku && tryMap.name) {
        colMap.sku = tryMap.sku;
        colMap.name = tryMap.name;
        colMap.category = tryMap.category;
        colMap.usd = tryMap.usd;
        colMap.eur = tryMap.eur;
        headerRowIdx = i;
        break;
      }
    }
  }

  if (!colMap.sku || !colMap.name) {
    return {
      rows: [],
      errors: [{ row: 0, message: `No se encontraron columnas de código y nombre. Columnas detectadas: ${Object.keys(rawRows[0] ?? {}).slice(0,8).join(", ")}`, skipped: true }],
      detectedColumns: colMap as ColMap,
      totalRawRows,
    };
  }

  const rows: ImportRow[] = [];
  const errors: ImportParseError[] = [];
  const seenSkus = new Map<string, number>();

  for (let i = headerRowIdx + 1; i < rawRows.length; i++) {
    const raw = rawRows[i];
    const skuRaw = cleanSku(raw[colMap.sku!]);
    const name  = String(raw[colMap.name!] ?? "").trim();

    // Skip blank rows
    if (!skuRaw && !name) continue;

    // Skip header-like rows that slipped through (titles, section headers)
    if (isHeaderLike(raw, colMap.sku!)) {
      errors.push({ row: i + 1, message: `Fila ${i + 1} parece encabezado o membrete ("${skuRaw}") — omitida.`, skipped: true });
      continue;
    }

    if (!skuRaw) {
      errors.push({ row: i + 1, message: `Fila ${i + 1}: código vacío — omitida.`, skipped: true });
      continue;
    }
    if (!name) {
      errors.push({ row: i + 1, message: `Fila ${i + 1}: nombre vacío para código "${skuRaw}" — omitida.`, skipped: true });
      continue;
    }
    if (name.length > 150) {
      errors.push({ row: i + 1, message: `Fila ${i + 1}: nombre de "${skuRaw}" supera 150 caracteres — se truncará a 148 chars.`, skipped: false });
    }

    const category = colMap.category ? String(raw[colMap.category] ?? "").trim() || null : null;
    const { original: usd_price_original, cents: usd_price_cents } = colMap.usd ? parsePrice(raw[colMap.usd]) : { original: null, cents: null };
    const { original: eur_price_original, cents: eur_price_cents } = colMap.eur ? parsePrice(raw[colMap.eur]) : { original: null, cents: null };

    // Detect duplicate SKU
    if (seenSkus.has(skuRaw)) {
      errors.push({ row: i + 1, message: `Fila ${i + 1}: código "${skuRaw}" duplicado en el archivo (primera aparición en fila ${seenSkus.get(skuRaw)}). Ambas se importarán; revisar si son variantes.`, skipped: false });
    }
    seenSkus.set(skuRaw, i + 1);

    rows.push({
      sku: skuRaw,
      name: name.length > 150 ? name.substring(0, 148) + "…" : name,
      category,
      usd_price_original,
      eur_price_original,
      usd_price_cents,
      eur_price_cents,
      raw,
    });
  }

  return {
    rows,
    errors,
    detectedColumns: colMap as ColMap,
    totalRawRows,
  };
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
};

export type ImportPreview = {
  mode: "partial" | "complete";
  toCreate: ImportPreviewRow[];
  toUpdate: ImportPreviewRow[];
  unchanged: ImportPreviewRow[];
  toMarkUnavailable: ImportPreviewRow[];  // only in 'complete' mode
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
  const skuMap = new Map(existingProducts.filter(p => p.sku).map(p => [p.sku!, p]));
  const preview: ImportPreview = {
    mode,
    toCreate: [], toUpdate: [], unchanged: [], toMarkUnavailable: [], conflicts: [],
    parseErrors: parsed.errors,
    inputRows: parsed.rows.length,
    existingProducts: existingProducts.length,
  };

  const seenInInput = new Set<string>();

  for (const row of parsed.rows) {
    seenInInput.add(row.sku);
    const existing = skuMap.get(row.sku);

    if (!existing) {
      preview.toCreate.push({
        action: "create",
        sku: row.sku, name: row.name, category: row.category,
        usd_price_cents: row.usd_price_cents,
        eur_price_cents: row.eur_price_cents,
        usd_price_original: row.usd_price_original,
        eur_price_original: row.eur_price_original,
      });
      continue;
    }

    // Compare prices
    const usdChanged = row.usd_price_cents !== null && row.usd_price_cents !== existing.base_price_cents;
    const eurChanged = row.eur_price_cents !== null && row.eur_price_cents !== existing.alt_price_cents;
    const nameChanged = row.name !== existing.name;

    if (!usdChanged && !eurChanged && !nameChanged) {
      preview.unchanged.push({ action: "no_change", sku: row.sku, name: row.name, existing, usd_price_cents: row.usd_price_cents, eur_price_cents: row.eur_price_cents, usd_price_original: row.usd_price_original, eur_price_original: row.eur_price_original });
      continue;
    }

    const priceChanged: ImportPreviewRow["priceChanged"] = {};
    if (usdChanged) priceChanged.usd = { from: existing.base_price_cents, to: row.usd_price_cents };
    if (eurChanged) priceChanged.eur = { from: existing.alt_price_cents, to: row.eur_price_cents };

    preview.toUpdate.push({
      action: "update",
      sku: row.sku, name: row.name, category: row.category,
      usd_price_cents: row.usd_price_cents,
      eur_price_cents: row.eur_price_cents,
      usd_price_original: row.usd_price_original,
      eur_price_original: row.eur_price_original,
      existing, priceChanged,
    });
  }

  if (mode === "complete") {
    for (const existing of existingProducts) {
      if (!existing.sku) continue;
      if (!seenInInput.has(existing.sku) && existing.is_available && existing.is_published) {
        preview.toMarkUnavailable.push({
          action: "mark_unavailable",
          sku: existing.sku, name: existing.name,
          usd_price_cents: existing.base_price_cents,
          eur_price_cents: existing.alt_price_cents,
          usd_price_original: existing.price_original,
          eur_price_original: existing.alt_price_original,
          existing,
        });
      }
    }
  }

  return preview;
}
