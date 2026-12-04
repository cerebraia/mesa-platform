/**
 * optimize-images.ts — Optimiza imágenes existentes en Supabase Storage.
 *
 * Modos:
 *   --dry-run   Simula; no sube ni actualiza BD (default).
 *   --run       Ejecuta la optimización real.
 *   --sample N  Procesa solo los primeros N archivos (prueba).
 *   --bucket B  Limita a un bucket específico.
 *   --min-kb K  Solo archivos mayores a K KB (default 200).
 *
 * Idempotente: salta archivos cuya ruta optimizada ya existe en Storage.
 * Reanudable:  lee docs/optimize-log.jsonl; salta IDs ya procesados.
 * Los originales NO se eliminan; la BD se actualiza para apuntar a la ruta nueva.
 * Cada fila del log: { id, bucket, oldPath, newPath, oldBytes, newBytes, savedBytes, status, ts }
 *
 * Uso:
 *   npx tsx scripts/optimize-images.ts --dry-run --sample 5
 *   npx tsx scripts/optimize-images.ts --run --sample 5
 *   npx tsx scripts/optimize-images.ts --run
 */

import { createClient } from "@supabase/supabase-js";
import * as fs   from "fs";
import * as path from "path";
import { processImage, type UploadType } from "../src/lib/image-processing.ts";

// ── Env ──────────────────────────────────────────────────────────────────────

const env = fs.existsSync(".env.local") ? fs.readFileSync(".env.local","utf-8") : "";
for (const l of env.split("\n")) {
  const m = l.match(/^([A-Z_][A-Z0-9_]*)=(.+)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g,"");
}
const URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SVC = process.env.SUPABASE_SERVICE_ROLE_KEY!;
if (!URL || !SVC) { console.error("Faltan env vars"); process.exit(1); }

const sb = createClient(URL, SVC, { auth: { persistSession: false } });

// ── Args ──────────────────────────────────────────────────────────────────────

const args    = process.argv.slice(2);
const DRY_RUN = !args.includes("--run");
const SAMPLE  = parseInt(args[args.indexOf("--sample")+1] ?? "0") || 0;
const BUCKET  = args.includes("--bucket") ? args[args.indexOf("--bucket")+1] : null;
const MIN_KB  = parseInt(args[args.indexOf("--min-kb")+1] ?? "200") || 200;

const LOG_FILE = "docs/optimize-log.jsonl";

// ── Logging ──────────────────────────────────────────────────────────────────

type LogEntry = {
  id: string; bucket: string; oldPath: string; newPath: string | null;
  oldBytes: number; newBytes: number; savedBytes: number;
  status: "ok" | "skipped" | "error" | "dry"; error?: string; ts: string;
};

function appendLog(entry: LogEntry) {
  fs.appendFileSync(LOG_FILE, JSON.stringify(entry) + "\n");
}

function loadProcessed(): Set<string> {
  if (!fs.existsSync(LOG_FILE)) return new Set();
  return new Set(
    fs.readFileSync(LOG_FILE,"utf-8").split("\n")
      .filter(Boolean)
      .map(l => { try { return (JSON.parse(l) as LogEntry).id; } catch { return ""; } })
      .filter(Boolean)
  );
}

// ── Image processing — delegates to src/lib/image-processing.ts ──────────────
// Uses type-specific targets (product=1080×1300, logo=600×600, cover=1200×630).

async function optimizeBuf(
  buf: Buffer,
  uploadType: UploadType = "product",
): Promise<{ data: Buffer; w: number; h: number } | null> {
  const result = await processImage(buf, uploadType);
  if (result.skipped) return null; // already small enough
  if (result.processedBytes >= buf.byteLength * 0.95) return null; // no meaningful savings
  return { data: result.buffer, w: result.dimensions.width, h: result.dimensions.height };
}

// ── Download from Storage ─────────────────────────────────────────────────────

async function download(bucket: string, filePath: string): Promise<Buffer> {
  const { data, error } = await sb.storage.from(bucket).download(filePath);
  if (error || !data) throw new Error(`download ${bucket}/${filePath}: ${error?.message}`);
  return Buffer.from(await data.arrayBuffer());
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  console.log(`\n${"=".repeat(60)}`);
  console.log(`optimize-images  mode=${DRY_RUN ? "DRY-RUN" : "RUN"}  min-kb=${MIN_KB}`);
  if (SAMPLE) console.log(`  sample=${SAMPLE}`);
  if (BUCKET) console.log(`  bucket=${BUCKET}`);
  console.log("=".repeat(60));

  const processed = loadProcessed();
  console.log(`\nEntradas en log previo: ${processed.size}`);

  // ── Gather product_images from DB ───────────────────────────────────────
  const { data: rows, error: dbErr } = await sb.from("product_images")
    .select("id, product_id, restaurant_id, storage_path, thumbnail_path");
  if (dbErr) { console.error("DB error:", dbErr.message); process.exit(1); }

  // Also process restaurant-assets (logos/covers) from restaurant_config
  const { data: configs } = await sb.from("restaurant_config")
    .select("restaurant_id, logo_path, cover_path, seo_image_path");

  type WorkItem = {
    id: string; bucket: string; path: string;
    isAsset: boolean; restaurantId: string; columnName?: string;
  };

  const items: WorkItem[] = [];

  for (const r of rows ?? []) {
    if (r.storage_path) {
      items.push({ id: `pi-${r.id}`, bucket: "product-images", path: r.storage_path,
        isAsset: false, restaurantId: r.restaurant_id });
    }
    // skip thumbnail_path (already small by design)
  }
  for (const c of configs ?? []) {
    for (const col of ["logo_path","cover_path","seo_image_path"] as const) {
      if (c[col]) {
        items.push({ id: `cfg-${c.restaurant_id}-${col}`, bucket: "restaurant-assets",
          path: c[col]!, isAsset: true, restaurantId: c.restaurant_id, columnName: col });
      }
    }
  }

  // Filter by bucket, min size (we don't have sizes here, will check on download),
  // and exclude already processed.
  const todo = items
    .filter(i => !processed.has(i.id))
    .filter(i => !BUCKET || i.bucket === BUCKET)
    .slice(0, SAMPLE || Infinity);

  console.log(`\nA procesar: ${todo.length} archivos (${items.length} total, ${processed.size} ya procesados)\n`);

  let ok = 0, skipped = 0, errors = 0;
  let savedTotal = 0;

  for (let idx = 0; idx < todo.length; idx++) {
    const item = todo[idx];
    const prefix = `[${idx+1}/${todo.length}]`;
    process.stdout.write(`${prefix} ${item.bucket}/${item.path.slice(0,50)}... `);

    try {
      const original = await download(item.bucket, item.path);
      const origKB   = original.byteLength / 1024;

      if (origKB < MIN_KB) {
        process.stdout.write(`skip (${origKB.toFixed(0)} KB < ${MIN_KB} KB)\n`);
        appendLog({ id: item.id, bucket: item.bucket, oldPath: item.path, newPath: null,
          oldBytes: original.byteLength, newBytes: original.byteLength, savedBytes: 0,
          status: "skipped", ts: new Date().toISOString() });
        skipped++;
        continue;
      }

      const uploadType: UploadType = item.isAsset
        ? (item.columnName === "logo_path" ? "logo"
           : item.columnName === "cover_path" ? "cover"
           : "seo_image")
        : "product";
      const result = await optimizeBuf(original, uploadType);

      if (!result || result.data.byteLength >= original.byteLength * 0.95) {
        // No meaningful savings
        process.stdout.write(`skip (already optimal, ${origKB.toFixed(0)} KB)\n`);
        appendLog({ id: item.id, bucket: item.bucket, oldPath: item.path, newPath: null,
          oldBytes: original.byteLength, newBytes: original.byteLength, savedBytes: 0,
          status: "skipped", ts: new Date().toISOString() });
        skipped++;
        continue;
      }

      const newKB    = result.data.byteLength / 1024;
      const savedKB  = origKB - newKB;
      const savings  = ((savedKB / origKB) * 100).toFixed(0);

      // New path: same directory, new name with _opt suffix and .webp extension
      const dir     = path.dirname(item.path);
      const base    = path.basename(item.path, path.extname(item.path));
      const newPath = dir === "." ? `${base}_opt.webp` : `${dir}/${base}_opt.webp`;

      if (DRY_RUN) {
        process.stdout.write(`DRY ${origKB.toFixed(0)}→${newKB.toFixed(0)} KB (-${savings}%)\n`);
        appendLog({ id: item.id, bucket: item.bucket, oldPath: item.path, newPath,
          oldBytes: original.byteLength, newBytes: result.data.byteLength,
          savedBytes: original.byteLength - result.data.byteLength,
          status: "dry", ts: new Date().toISOString() });
        savedTotal += original.byteLength - result.data.byteLength;
        ok++;
        continue;
      }

      // Verify the processed buffer is a valid image before uploading
      // Dimensions come from processImage result — always valid if no error thrown.
      if (!result.w || !result.h) {
        throw new Error("output image invalid (zero dimensions)");
      }

      // Upload optimized to new path
      const { error: upErr } = await sb.storage.from(item.bucket)
        .upload(newPath, result.data, { contentType: "image/webp", upsert: false });
      if (upErr && !upErr.message.includes("already exists")) {
        throw new Error(`upload: ${upErr.message}`);
      }

      // Update DB reference
      if (item.isAsset && item.columnName) {
        await sb.from("restaurant_config")
          .update({ [item.columnName]: newPath })
          .eq("restaurant_id", item.restaurantId);
      } else {
        await sb.from("product_images")
          .update({ storage_path: newPath })
          .eq("id", item.id.replace("pi-",""));
      }

      process.stdout.write(`OK  ${origKB.toFixed(0)}→${newKB.toFixed(0)} KB (-${savings}%)\n`);
      appendLog({ id: item.id, bucket: item.bucket, oldPath: item.path, newPath,
        oldBytes: original.byteLength, newBytes: result.data.byteLength,
        savedBytes: original.byteLength - result.data.byteLength,
        status: "ok", ts: new Date().toISOString() });
      savedTotal += original.byteLength - result.data.byteLength;
      ok++;

    } catch(e) {
      const msg = (e as Error).message;
      process.stdout.write(`ERROR ${msg}\n`);
      appendLog({ id: item.id, bucket: item.bucket, oldPath: item.path, newPath: null,
        oldBytes: 0, newBytes: 0, savedBytes: 0, status: "error", error: msg,
        ts: new Date().toISOString() });
      errors++;
    }
  }

  console.log(`\n${"─".repeat(60)}`);
  console.log(`Resultado: OK=${ok}  skipped=${skipped}  errors=${errors}`);
  console.log(`Ahorro${DRY_RUN?" estimado":""}: ${(savedTotal/1024/1024).toFixed(1)} MB`);
  console.log(`Log: ${LOG_FILE}`);
}

main().catch(e => { console.error("FATAL:", e.message); process.exit(1); });
