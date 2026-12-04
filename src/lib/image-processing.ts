/**
 * image-processing.ts — Server-side image resizing and compression via sharp.
 *
 * Rules:
 * - Convert all uploads to WebP (smaller, same visual quality).
 * - Preserve transparency (PNG alpha channel → WebP with lossless fallback).
 * - Never upscale (withoutEnlargement).
 * - Cap dimensions by upload type; keep aspect ratio.
 * - Generate a square thumbnail for product cards (reduces catalog egress).
 * - Skip recompression when the input is already smaller than the target limit.
 */

import sharp from "sharp";

// ── Target dimensions by upload type ────────────────────────────────────────

export type UploadType = "product" | "product_thumb" | "logo" | "cover" | "seo_image";

const TARGETS: Record<UploadType, { maxW: number; maxH: number; quality: number }> = {
  product:       { maxW: 1080, maxH: 1300, quality: 82 },
  product_thumb: { maxW:  400, maxH:  400, quality: 80 },
  logo:          { maxW:  600, maxH:  600, quality: 85 },
  cover:         { maxW: 1200, maxH:  630, quality: 82 },
  seo_image:     { maxW: 1200, maxH:  630, quality: 82 },
};

// Skip recompression when output is already below this size (bytes).
// Avoids degrading already-optimized WebPs.
const SKIP_RECOMPRESS_BELOW = 100 * 1024; // 100 KB

export type ProcessResult = {
  buffer: Buffer;
  contentType: "image/webp";
  ext: "webp";
  originalBytes: number;
  processedBytes: number;
  savedBytes: number;
  skipped: boolean;        // true when input was already small enough
  dimensions: { width: number; height: number };
};

/**
 * processImage — resize + compress an image buffer.
 *
 * @param input      Raw file bytes (any format sharp can read).
 * @param uploadType How the image will be used; drives target dimensions.
 * @param isThumb    When true, crops to a 1:1 square (product card thumbnail).
 */
export async function processImage(
  input: ArrayBuffer | Buffer,
  uploadType: UploadType,
  isThumb = false,
): Promise<ProcessResult> {
  const buf = input instanceof Buffer ? input : Buffer.from(input as ArrayBuffer);
  const originalBytes = buf.byteLength;
  const target = TARGETS[uploadType];

  // If the input is already a small WebP, skip recompression to avoid quality loss.
  if (
    originalBytes < SKIP_RECOMPRESS_BELOW &&
    uploadType !== "product_thumb"
  ) {
    const meta = await sharp(buf).metadata();
    if (meta.format === "webp") {
      return {
        buffer: buf,
        contentType: "image/webp",
        ext: "webp",
        originalBytes,
        processedBytes: originalBytes,
        savedBytes: 0,
        skipped: true,
        dimensions: { width: meta.width ?? 0, height: meta.height ?? 0 },
      };
    }
  }

  let pipeline = sharp(buf, { failOn: "error" });

  // Detect transparency so we can preserve it.
  const meta = await pipeline.metadata();
  const hasAlpha = meta.hasAlpha ?? false;

  if (isThumb || uploadType === "product_thumb") {
    // Square thumbnail: cover crop to target.
    pipeline = pipeline.resize(target.maxW, target.maxH, {
      fit: "cover",
      position: "center",
      withoutEnlargement: true,
    });
  } else {
    // Fit within bounding box, preserve aspect ratio, never upscale.
    pipeline = pipeline.resize(target.maxW, target.maxH, {
      fit: "inside",
      withoutEnlargement: true,
    });
  }

  const processed = await pipeline
    .webp({
      quality: target.quality,
      lossless: hasAlpha,   // lossless preserves hard alpha edges (logos)
      effort: 4,            // 0-6; 4 is a good speed/size balance
    })
    .toBuffer({ resolveWithObject: true });

  const processedBytes = processed.data.byteLength;

  return {
    buffer: processed.data,
    contentType: "image/webp",
    ext: "webp",
    originalBytes,
    processedBytes,
    savedBytes: originalBytes - processedBytes,
    skipped: false,
    dimensions: { width: processed.info.width, height: processed.info.height },
  };
}
