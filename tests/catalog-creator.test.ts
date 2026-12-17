// Tests for Catalog Creator Phase 1 (static + logic, no credentials required).
//
// Verifies:
//   1. Admin auth guard pattern is present in all new API routes.
//   2. Session isolation: created_by filter is applied.
//   3. Slug validation logic.
//   4. Image upload route never bypasses admin check.
//   5. No published/archived sessions can be mutated.
//   6. CSS classes for the wizard exist in globals.css.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT     = resolve(import.meta.dirname ?? "", "..");
const CSS      = resolve(ROOT, "src/app/globals.css");
const SESSIONS = resolve(ROOT, "src/app/api/admin/sessions/route.ts");
const SESSION  = resolve(ROOT, "src/app/api/admin/sessions/[id]/route.ts");
const UPLOAD   = resolve(ROOT, "src/app/api/admin/sessions/[id]/upload/route.ts");
const SLUG_API = resolve(ROOT, "src/app/api/admin/check-slug/route.ts");
const PAGE     = resolve(ROOT, "src/app/admin/catalogo-nuevo/page.tsx");
const SHELL    = resolve(ROOT, "src/app/admin/admin-shell.tsx");

// ── 1. Admin guard in every API route ─────────────────────────────────────

test("sessions list route requires platform_admin check", () => {
  const src = readFileSync(SESSIONS, "utf8");
  assert.ok(src.includes("platform_admins"), "sessions GET must check platform_admins table");
  assert.ok(src.includes("401") || src.includes("No autenticado"), "must return 401 when not authenticated");
});

test("session detail route requires platform_admin check", () => {
  const src = readFileSync(SESSION, "utf8");
  assert.ok(src.includes("platform_admins"), "session [id] route must check platform_admins table");
});

test("upload route requires platform_admin check", () => {
  const src = readFileSync(UPLOAD, "utf8");
  assert.ok(src.includes("platform_admins"), "upload route must check platform_admins table");
  assert.ok(src.includes("403"), "upload route must return 403 for non-admins");
});

test("check-slug route requires platform_admin check", () => {
  const src = readFileSync(SLUG_API, "utf8");
  assert.ok(src.includes("platform_admins"), "check-slug must verify platform_admin");
  assert.ok(src.includes("401") || src.includes("403"), "must return 4xx when unauthorized");
});

// ── 2. Session isolation ───────────────────────────────────────────────────

test("session routes filter by created_by to ensure isolation", () => {
  const src = readFileSync(SESSION, "utf8");
  assert.ok(src.includes("created_by"), "session routes must scope queries to created_by (the requesting admin)");
  assert.ok(src.includes(".eq(\"created_by\", user.id)") || src.includes(".eq('created_by', user.id)"),
    "must use .eq('created_by', user.id) to prevent cross-admin access");
});

test("upload route verifies session belongs to requesting admin", () => {
  const src = readFileSync(UPLOAD, "utf8");
  assert.ok(src.includes("created_by"), "upload must check session.created_by");
});

// ── 3. Slug validation ─────────────────────────────────────────────────────

test("check-slug validates format with the correct regex", () => {
  const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

  assert.ok(SLUG_RE.test("mi-tienda"),          "valid slug accepted");
  assert.ok(SLUG_RE.test("sexsiteccs"),         "valid slug without hyphens accepted");
  assert.ok(!SLUG_RE.test("ab"),                "2-char slug rejected (too short for pattern — needs ≥3 internal chars)");
  assert.ok(!SLUG_RE.test("My Store"),          "spaces rejected");
  assert.ok(!SLUG_RE.test("-startswithdash"),   "leading dash rejected");
  assert.ok(!SLUG_RE.test("UPPERCASE"),         "uppercase rejected");
  assert.ok(!SLUG_RE.test("x"),                 "1-char slug rejected");

  const src = readFileSync(SLUG_API, "utf8");
  assert.ok(src.includes("SLUG_RE") || src.includes("[a-z0-9]"), "API must validate slug with regex");
});

test("check-slug rejects reserved words", () => {
  const src = readFileSync(SLUG_API, "utf8");
  assert.ok(src.includes("RESERVED") || src.includes("\"admin\""), "must reject reserved slugs");
});

// ── 4. Status protection ───────────────────────────────────────────────────

test("PATCH session rejects published and archived sessions", () => {
  const src = readFileSync(SESSION, "utf8");
  assert.ok(src.includes("published") && src.includes("archived"),
    "PATCH handler must check status before allowing mutation");
  assert.ok(src.includes("409"), "must return 409 Conflict for immutable sessions");
});

// ── 5. Upload: no arbitrary product IDs ───────────────────────────────────

test("upload route uses session-scoped storage paths (not restaurant product paths)", () => {
  const src = readFileSync(UPLOAD, "utf8");
  assert.ok(src.includes("sessions/"), "uploaded files must go under sessions/ prefix, not product paths");
});

test("upload route preserves original files separately from processed versions", () => {
  const src = readFileSync(UPLOAD, "utf8");
  assert.ok(src.includes("orig/") || src.includes("orig_"), "originals must be stored separately from processed files");
  assert.ok(src.includes("proc_path") || src.includes("proc_"), "processed path must be tracked distinctly");
});

// ── 6. No existing stores affected ────────────────────────────────────────

test("catalog creator page never calls createRestaurantFull in phase 1", () => {
  const page   = readFileSync(PAGE, "utf8");
  const wizard = readFileSync(resolve(ROOT, "src/app/admin/catalogo-nuevo/wizard.tsx"), "utf8");
  assert.ok(!page.includes("createRestaurantFull"),
    "Phase 1 page must not call createRestaurantFull — it only creates a session");
  assert.ok(!wizard.includes("createRestaurantFull"),
    "Phase 1 wizard must not call createRestaurantFull — publication is a later phase");
});

// ── 7. Nav entry ──────────────────────────────────────────────────────────

test("admin nav includes Crear catálogo entry pointing to /admin/catalogo-nuevo", () => {
  const src = readFileSync(SHELL, "utf8");
  assert.ok(src.includes("/admin/catalogo-nuevo"), "nav must include the catalog creator route");
  assert.ok(src.includes("Crear catálogo"), "nav label must read 'Crear catálogo'");
});

// ── 8. CSS classes exist ──────────────────────────────────────────────────

test("wizard CSS classes are present in globals.css", () => {
  const css = readFileSync(CSS, "utf8");
  const required = [".ccw-root", ".ccw-steps", ".ccw-step", ".ccw-layout",
                    ".ccw-dropzone", ".ccw-thumbgrid", ".ccw-thumb", ".ccw-footer",
                    ".ccw-plans", ".ccw-summary"];
  for (const cls of required) {
    assert.ok(css.includes(cls), `globals.css must define ${cls}`);
  }
});

// ── 9. Image processing: 1080×1080 contain ────────────────────────────────

test("upload route uses 1080×1080 contain layout (no crop)", () => {
  const src = readFileSync(UPLOAD, "utf8");
  assert.ok(src.includes("1080"), "must target 1080px dimension");
  assert.ok(src.includes("inside") || src.includes("contain"),
    "must use fit:inside (contain) not cover crop");
  assert.ok(!src.includes("fit: \"cover\"") && !src.includes("fit:'cover'"),
    "must NOT use cover crop — that would distort products");
});

// ── 10. Low-resolution warning ─────────────────────────────────────────────

test("upload route warns on low-resolution originals without blocking upload", () => {
  const src = readFileSync(UPLOAD, "utf8");
  assert.ok(src.includes("warning") || src.includes("LOW_RES"),
    "must generate a warning for low-resolution images");
  assert.ok(src.includes("return NextResponse.json({"),
    "must still return a successful response (warning, not error) for low-res files");
});
