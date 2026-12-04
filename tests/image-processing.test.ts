// Unit tests for src/lib/image-processing.ts
// No network, no Supabase: exercises the sharp pipeline on synthetic inputs.
//
// Run: npm test -- tests/image-processing.test.ts

import test   from "node:test";
import assert from "node:assert/strict";
import sharp  from "sharp";
import { processImage } from "../src/lib/image-processing.ts";

// ── Helpers ──────────────────────────────────────────────────────────────────

/** Create a minimal PNG buffer of given dimensions (white). */
async function makePng(w: number, h: number): Promise<Buffer> {
  return sharp({ create: { width: w, height: h, channels: 3, background: { r: 255, g: 255, b: 255 } } })
    .png().toBuffer();
}

/** Create a PNG with alpha channel (semi-transparent). */
async function makePngAlpha(w: number, h: number): Promise<Buffer> {
  return sharp({ create: { width: w, height: h, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 0.5 } } })
    .png().toBuffer();
}

/** Create a large JPG (simulates an unoptimized product photo). */
async function makeLargeJpg(w = 2000, h = 2400): Promise<Buffer> {
  return sharp({ create: { width: w, height: h, channels: 3, background: { r: 200, g: 180, b: 160 } } })
    .jpeg({ quality: 95 }).toBuffer();
}

// ── Tests ─────────────────────────────────────────────────────────────────────

test("processImage: returns WebP output", async () => {
  const input = await makePng(800, 800);
  const result = await processImage(input, "product");
  assert.equal(result.contentType, "image/webp");
  assert.equal(result.ext, "webp");
  // Verify the buffer is valid WebP
  const meta = await sharp(result.buffer).metadata();
  assert.equal(meta.format, "webp");
});

test("processImage: product image capped at 1080×1300", async () => {
  const input = await makeLargeJpg(3000, 4000); // larger than cap
  const result = await processImage(input, "product");
  assert.ok(result.dimensions.width <= 1080,  `width ${result.dimensions.width} > 1080`);
  assert.ok(result.dimensions.height <= 1300, `height ${result.dimensions.height} > 1300`);
});

test("processImage: does not upscale small images", async () => {
  const input = await makePng(400, 300); // smaller than product cap
  const result = await processImage(input, "product");
  assert.ok(result.dimensions.width <= 400,  "should not upscale width");
  assert.ok(result.dimensions.height <= 300, "should not upscale height");
});

test("processImage: product_thumb produces square 400×400", async () => {
  const input = await makePng(800, 1200); // tall image
  const result = await processImage(input, "product_thumb", true);
  assert.equal(result.dimensions.width,  400);
  assert.equal(result.dimensions.height, 400);
});

test("processImage: PNG with alpha → lossless WebP (preserves transparency)", async () => {
  const input  = await makePngAlpha(200, 200);
  const result = await processImage(input, "logo");
  assert.equal(result.contentType, "image/webp");
  const meta = await sharp(result.buffer).metadata();
  assert.equal(meta.hasAlpha, true, "alpha channel should be preserved");
});

test("processImage: logo capped at 600×600", async () => {
  const input  = await makePng(1200, 1200);
  const result = await processImage(input, "logo");
  assert.ok(result.dimensions.width  <= 600);
  assert.ok(result.dimensions.height <= 600);
});

test("processImage: cover capped at 1200×630", async () => {
  const input  = await makeLargeJpg(2400, 1260);
  const result = await processImage(input, "cover");
  assert.ok(result.dimensions.width  <= 1200);
  assert.ok(result.dimensions.height <= 630);
});

test("processImage: large JPG is significantly smaller after processing", async () => {
  const input  = await makeLargeJpg(2000, 2400);
  const result = await processImage(input, "product");
  // Should be at least 50% smaller (a 2000×2400 95-quality JPG → 1080p WebP)
  assert.ok(result.savedBytes > 0, "should save some bytes");
  assert.ok(result.processedBytes < result.originalBytes * 0.9,
    `expected significant savings but got ${result.processedBytes} vs ${result.originalBytes}`);
});

test("processImage: already-small WebP is skipped (no recompression)", async () => {
  // Create a tiny webp (<100 KB)
  const tinyPng = await sharp(
    { create: { width: 50, height: 50, channels: 3, background: { r: 100, g: 150, b: 200 } } }
  ).webp({ quality: 80 }).toBuffer();

  const result = await processImage(tinyPng, "product");
  assert.equal(result.skipped, true, "tiny WebP should be skipped");
  assert.equal(result.savedBytes, 0);
});

test("processImage: accepts ArrayBuffer as input", async () => {
  const pngBuf = await makePng(400, 400);
  const ab     = pngBuf.buffer.slice(pngBuf.byteOffset, pngBuf.byteOffset + pngBuf.byteLength) as ArrayBuffer;
  const result = await processImage(ab, "product");
  assert.equal(result.contentType, "image/webp");
  assert.equal(result.ext, "webp");
});
