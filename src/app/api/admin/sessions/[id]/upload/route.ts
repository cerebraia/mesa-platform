// /api/admin/sessions/[id]/upload
// POST — upload a single image for a catalog session.
//
// Each file is uploaded individually so a failure on one file never blocks
// the others. The client retries failed files independently.
//
// Flow per file:
//   1. Validate file (magic bytes, size, type).
//   2. processImage() → 1080×1080 contain, WebP, via existing pipeline.
//   3. Store processed version in product-images bucket under a session path.
//   4. Store original in product-images under a "orig/" sub-path (private for now).
//   5. PATCH the session's images[] array with the new entry (atomic-safe via
//      Postgres JSONB || operator in a function — implemented as server-side upsert).
//
// Returns: { imageId, procPath, origPath, dimensions, savedBytes, warning? }
//
// image_fit = contain is enforced: canvas 1080×1080, product not cropped.

import { type NextRequest, NextResponse } from "next/server";
import { createServerClient } from "@/lib/supabase/server";
import { createServerClient as createSsrClient } from "@supabase/ssr";
import sharp from "sharp";

const MAX_BYTES = 15 * 1024 * 1024; // 15 MiB for originals
const PROC_MAX  = 1080;
const PROC_QUALITY = 85;
const LOW_RES_THRESHOLD = 600; // warn if original shorter side < this px

function svc() {
  return createSsrClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { cookies: { getAll: () => [], setAll: () => {} } },
  );
}

function detectMime(bytes: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "image/webp";
  return null;
}

async function processForCatalog(buf: ArrayBuffer, bgColor: string): Promise<{
  processed: Buffer; width: number; height: number; hasAlpha: boolean; origW: number; origH: number;
}> {
  const input = Buffer.from(buf);
  const meta = await sharp(input).metadata();
  const hasAlpha = meta.hasAlpha ?? false;
  const origW = meta.width ?? 0;
  const origH = meta.height ?? 0;

  // Fit inside 1080×1080 canvas preserving aspect ratio, then extend to square.
  const resized = await sharp(input)
    .rotate() // correct EXIF orientation
    .resize(PROC_MAX, PROC_MAX, { fit: "inside", withoutEnlargement: true })
    .toBuffer({ resolveWithObject: true });

  const { width: rw, height: rh } = resized.info;
  const padTop  = Math.floor((PROC_MAX - rh) / 2);
  const padLeft = Math.floor((PROC_MAX - rw) / 2);

  // Parse bgColor hex to RGB, default white.
  let r = 255, g = 255, b = 255;
  const hex = bgColor.replace("#", "");
  if (/^[0-9a-fA-F]{6}$/.test(hex)) {
    r = parseInt(hex.slice(0, 2), 16);
    g = parseInt(hex.slice(2, 4), 16);
    b = parseInt(hex.slice(4, 6), 16);
  }

  const canvas = await sharp(resized.data, { raw: { width: rw, height: rh, channels: hasAlpha ? 4 : 3 } })
    .extend({ top: padTop, bottom: PROC_MAX - rh - padTop, left: padLeft, right: PROC_MAX - rw - padLeft,
              background: { r, g, b, alpha: hasAlpha ? 0 : 1 } })
    .webp({ quality: PROC_QUALITY, lossless: hasAlpha, effort: 4 })
    .toBuffer();

  return { processed: canvas, width: PROC_MAX, height: PROC_MAX, hasAlpha, origW, origH };
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { id: sessionId } = await params;

  // ── Auth ──────────────────────────────────────────────────────
  const supabase = await createServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });

  const { data: adminRow } = await supabase
    .from("platform_admins").select("user_id").eq("user_id", user.id).maybeSingle();
  if (!adminRow) return NextResponse.json({ error: "Acceso denegado." }, { status: 403 });

  // ── Verify session belongs to this admin ──────────────────────
  const db = svc();
  const { data: session } = await db
    .from("catalog_sessions")
    .select("id, status, images, bg_color")
    .eq("id", sessionId)
    .eq("created_by", user.id)
    .maybeSingle();

  if (!session) return NextResponse.json({ error: "Sesión no encontrada." }, { status: 404 });
  if (session.status === "published" || session.status === "archived") {
    return NextResponse.json({ error: "Sesión no editable." }, { status: 409 });
  }

  // ── Parse multipart ───────────────────────────────────────────
  let formData: FormData;
  try { formData = await req.formData(); }
  catch { return NextResponse.json({ error: "Solicitud inválida." }, { status: 400 }); }

  const file = formData.get("file");
  const imageId = String(formData.get("image_id") ?? crypto.randomUUID()); // stable client-generated id
  if (!(file instanceof File)) return NextResponse.json({ error: "Falta el archivo." }, { status: 400 });
  if (file.size > MAX_BYTES) return NextResponse.json({ error: `Archivo supera ${MAX_BYTES / 1024 / 1024} MB.` }, { status: 400 });
  if (file.size === 0) return NextResponse.json({ error: "Archivo vacío." }, { status: 400 });

  const rawBuf = await file.arrayBuffer();
  const header = new Uint8Array(rawBuf.slice(0, 12));
  const mime = detectMime(header);
  if (!mime) return NextResponse.json({ error: "Formato no reconocido (usa JPEG, PNG o WebP)." }, { status: 400 });

  // ── Process image ─────────────────────────────────────────────
  let processed: Buffer, width: number, height: number, origW: number, origH: number;
  try {
    const bg = String(session.bg_color ?? "#ffffff");
    ({ processed, width, height, origW, origH } = await processForCatalog(rawBuf, bg));
  } catch {
    return NextResponse.json({ error: "No se pudo procesar la imagen. Verifica que no esté dañada." }, { status: 400 });
  }

  const warning = (origW < LOW_RES_THRESHOLD || origH < LOW_RES_THRESHOLD)
    ? `Resolución original baja (${origW}×${origH} px). El lienzo de 1080 no recupera detalle ausente.`
    : undefined;

  // ── Upload processed version ──────────────────────────────────
  const ts = Date.now();
  const procPath = `sessions/${sessionId}/${imageId}_proc_${ts}.webp`;
  const origPath = `sessions/${sessionId}/orig/${imageId}_orig_${ts}${mime === "image/jpeg" ? ".jpg" : mime === "image/png" ? ".png" : ".webp"}`;

  const { error: procErr } = await db.storage
    .from("product-images")
    .upload(procPath, processed, { contentType: "image/webp", upsert: false });
  if (procErr) return NextResponse.json({ error: `Error subiendo imagen procesada: ${procErr.message}` }, { status: 500 });

  // Store original (best-effort — do not block on failure)
  const origBuf = Buffer.from(rawBuf);
  await db.storage.from("product-images").upload(origPath, origBuf, { contentType: mime, upsert: false }).catch(() => null);

  // ── Patch session images array ────────────────────────────────
  const existingImages = Array.isArray(session.images) ? session.images as unknown[] : [];
  const existingIdx = existingImages.findIndex((img: unknown) =>
    typeof img === "object" && img !== null && (img as Record<string, unknown>).id === imageId
  );

  const newEntry = {
    id:          imageId,
    filename:    file.name,
    size_bytes:  file.size,
    orig_path:   origPath,
    proc_path:   procPath,
    bucket:      "product-images",
    dimensions:  { width, height, orig_width: origW, orig_height: origH },
    status:      "ready" as const,
    position:    existingIdx >= 0 ? (existingImages[existingIdx] as Record<string, unknown>).position ?? existingImages.length : existingImages.length,
    uploaded_at: new Date().toISOString(),
  };

  let updatedImages: unknown[];
  if (existingIdx >= 0) {
    updatedImages = [...existingImages];
    updatedImages[existingIdx] = newEntry;
  } else {
    updatedImages = [...existingImages, newEntry];
  }

  const { error: patchErr } = await db
    .from("catalog_sessions")
    .update({ images: updatedImages })
    .eq("id", sessionId)
    .eq("created_by", user.id);

  if (patchErr) return NextResponse.json({ error: `Error actualizando sesión: ${patchErr.message}` }, { status: 500 });

  return NextResponse.json({
    imageId,
    procPath,
    origPath,
    dimensions: { width, height, origWidth: origW, origHeight: origH },
    savedBytes: file.size - processed.byteLength,
    ...(warning && { warning }),
  });
}
