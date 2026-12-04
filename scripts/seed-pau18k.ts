/**
 * seed-pau18k.ts — Importa PAU 18K como tienda en borrador.
 *
 * Estado final: restaurant active, productos is_published=false.
 * El catálogo público abre pero muestra todos los productos como no publicados
 * hasta que el administrador los apruebe uno a uno desde el panel.
 *
 * Idempotente: detecta restaurant por slug, productos por nombre exacto.
 * --dry-run simula sin escribir. --rollback elimina todo lo creado.
 *
 * Falta:  correo propietario → no se crea usuario.
 *         ciudad/delivery   → no se configura delivery.
 *         validación precios → todos los productos quedan is_published=false.
 *
 * Uso:
 *   npx tsx scripts/seed-pau18k.ts --dry-run
 *   npx tsx scripts/seed-pau18k.ts --run
 *   npx tsx scripts/seed-pau18k.ts --rollback   ← borra todo lo importado
 */

import { createClient } from "@supabase/supabase-js";
import * as fs   from "fs";
import * as path from "path";

// ── Env ───────────────────────────────────────────────────────────────────────
const env = fs.existsSync(".env.local") ? fs.readFileSync(".env.local","utf-8") : "";
for (const l of env.split("\n")) {
  const m = l.match(/^([A-Z_][A-Z0-9_]*)=(.+)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g,"");
}
const SUPA_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SVC_KEY  = process.env.SUPABASE_SERVICE_ROLE_KEY!;
if (!SUPA_URL || !SVC_KEY) { console.error("Faltan env vars"); process.exit(1); }
const sb = createClient(SUPA_URL, SVC_KEY, { auth: { persistSession: false } });

const DRY_RUN  = !process.argv.includes("--run");
const ROLLBACK = process.argv.includes("--rollback");
const BASE_DIR = path.join(process.env.HOME ?? "", "Documents/Proyectos/mesa-platform/catalogos/PAU18K_completo");

// ── Logging ───────────────────────────────────────────────────────────────────
const ok   = (m: string) => console.log(`  ✓ ${m}`);
const warn = (m: string) => console.log(`  ⚠ ${m}`);
const skip = (m: string) => console.log(`  · ${m}`);
const step = (m: string) => console.log(`\n── ${m}`);
const dry  = (m: string) => console.log(`  [DRY] ${m}`);

// ── Tienda ────────────────────────────────────────────────────────────────────
const SLUG           = "pau18k";
const PRIMARY_COLOR  = "#B8912A";   // dorado
const BG_COLOR       = "#FFF5ED";   // crema
const SECONDARY_COLOR = "#C9A96E";  // beige dorado

// ── Productos ─────────────────────────────────────────────────────────────────
// Notas de precio:
//   publicado_pdf            → base_price_cents normal
//   desde                    → base_price_cents normal + nota en descripción
//   referencial_sujeto_cambios → "Precio de referencia." prefijo activa UI sentinel
//   consultar                → base_price_cents = 0 → UI muestra "Precio por confirmar"
//
// NOTA IA: todas las imágenes son recreaciones con IA. Pueden diferir del PDF
// en colores exactos de balines, tejido y dijes. Validar antes de publicar.

type PriceTipo = "publicado_pdf" | "desde" | "referencial_sujeto_cambios" | "consultar";
interface ProdDef {
  sku:         string;
  nombre:      string;
  categoria:   string;
  descripcion: string;
  tipo_precio: PriceTipo;
  precio_usd:  number | null;
  imagen_webp: string;         // filename only within webp/
  pagina:      number;
  position:    number;
}

function buildDescription(def: ProdDef): string {
  const base = def.descripcion;
  switch (def.tipo_precio) {
    case "desde":
      return `${base}. Precio desde. El precio final varía según personalización; consultar opciones por WhatsApp.`;
    case "referencial_sujeto_cambios":
      // "Precio de referencia." prefix activates the UI sentinel in public-menu-client.tsx
      return `Precio de referencia. ${base}. Precio sujeto a cambios; confirmar cotización actual por WhatsApp.`;
    case "consultar":
      return `${base}. Precio a consultar por WhatsApp.`;
    default:
      return base;
  }
}

function priceCents(def: ProdDef): number {
  if (def.tipo_precio === "consultar" || def.precio_usd === null) return 0;
  return Math.round(def.precio_usd * 100);
}

const rawProducts = JSON.parse(
  fs.readFileSync(path.join(BASE_DIR,"productos.json"),"utf-8")
) as Array<{
  sku:string; categoria:string; nombre:string; descripcion:string;
  precio_usd:number|null; tipo_precio:string; imagen_webp:string;
  pagina:number;
}>;

const PRODUCTS: ProdDef[] = rawProducts.map((p, i) => ({
  sku:         p.sku,
  nombre:      p.nombre,
  categoria:   p.categoria,
  descripcion: p.descripcion,
  tipo_precio: p.tipo_precio as PriceTipo,
  precio_usd:  p.precio_usd,
  imagen_webp: path.basename(p.imagen_webp),
  pagina:      p.pagina,
  position:    i,
}));

const CATEGORIES = [...new Set(PRODUCTS.map(p => p.categoria))];
const CAT_POSITION: Record<string,number> = { "Bebés": 0, "Adultos": 1 };

// ── Helpers ───────────────────────────────────────────────────────────────────

async function ensureRestaurant(): Promise<string> {
  const { data } = await sb.from("restaurants").select("id,name").eq("slug",SLUG).maybeSingle();
  if (data) { skip(`Restaurante ya existe: ${data.name} (${data.id})`); return data.id as string; }
  if (DRY_RUN) { dry("Crearía restaurante pau18k"); return "dry-run-id"; }
  const { data: r, error } = await sb.from("restaurants").insert({
    name: "PAU 18K", slug: SLUG, currency: "USD", timezone: "America/Caracas", status: "active",
  }).select("id").single();
  if (error) { console.error("Error creando restaurante:", error.message); process.exit(1); }
  ok(`Restaurante creado: pau18k (${r.id})`);
  return r.id as string;
}

async function seedConfig(restaurantId: string) {
  if (DRY_RUN) { dry("Crearía restaurant_config con tema crema/dorado"); return; }
  const { error } = await sb.from("restaurant_config").upsert({
    restaurant_id:       restaurantId,
    description:         "Pulseras artesanales en macramé con elementos de oro 18K, diseñadas a mano. Personaliza tu pulsera según colores, balines y dijes disponibles.",
    primary_color:       PRIMARY_COLOR,
    secondary_color:     SECONDARY_COLOR,
    background_color:    BG_COLOR,
    phone:               "+584245163303",
    whatsapp:            "584245163303",
    instagram_url:       "https://www.instagram.com/by.pau18k/",
    orders_enabled:      true,
    checkout_mode:       "whatsapp_simple",
    show_prices:         true,
    pickup_enabled:      false,
    delivery_enabled:    false,
    is_temporarily_closed: false,
    closed_message:      null,
    seo_title:           "PAU 18K | Pulseras artesanales macramé y oro",
    seo_description:     "Pulseras artesanales en macramé con elementos de oro 18K. Personaliza tu pulsera por WhatsApp.",
    allow_indexing:      false,  // borrador → no indexar todavía
  }, { onConflict: "restaurant_id" });
  if (error) { console.error("Error en config:", error.message); process.exit(1); }
  ok("Config: tema crema/dorado, whatsapp_simple, no indexado (borrador)");
}

async function ensureCategory(restaurantId: string, name: string): Promise<string> {
  const { data } = await sb.from("categories")
    .select("id").eq("restaurant_id", restaurantId).eq("name", name).maybeSingle();
  if (data) { skip(`Categoría existente: ${name}`); return data.id as string; }
  if (DRY_RUN) { dry(`Crearía categoría: ${name}`); return `dry-cat-${name}`; }
  const { data: c, error } = await sb.from("categories").insert({
    restaurant_id: restaurantId, name, position: CAT_POSITION[name] ?? 99, is_active: true,
  }).select("id").single();
  if (error) { console.error(`Error categoría ${name}:`, error.message); process.exit(1); }
  ok(`Categoría creada: ${name}`);
  return c.id as string;
}

async function upsertProduct(restaurantId: string, catId: string, def: ProdDef): Promise<string> {
  const { data: existing } = await sb.from("products")
    .select("id").eq("restaurant_id", restaurantId).eq("name", def.nombre).maybeSingle();
  const description = buildDescription(def);
  const price_cents = priceCents(def);

  if (existing) {
    if (!DRY_RUN) {
      await sb.from("products").update({
        category_id: catId, description, base_price_cents: price_cents, position: def.position,
      }).eq("id", existing.id);
    }
    skip(`Producto actualizado: ${def.nombre} [${def.sku}]`);
    return existing.id as string;
  }
  if (DRY_RUN) { dry(`Crearía: ${def.nombre} [${def.sku}] $${def.precio_usd ?? "consultar"}`); return `dry-${def.sku}`; }

  const { data, error } = await sb.from("products").insert({
    restaurant_id:    restaurantId,
    category_id:      catId,
    name:             def.nombre,
    description,
    base_price_cents: price_cents,
    is_published:     false,   // BORRADOR — revisar antes de publicar
    is_available:     true,
    position:         def.position,
  }).select("id").single();
  if (error) { console.error(`Error producto ${def.nombre}:`, error.message); process.exit(1); }
  ok(`Producto creado: ${def.nombre} [${def.sku}] ${def.tipo_precio === "consultar" ? "consultar" : `$${def.precio_usd}`}`);
  return data.id as string;
}

async function uploadImage(restaurantId: string, productId: string, filename: string): Promise<string | null> {
  const { data: existing } = await sb.from("product_images")
    .select("id,storage_path").eq("product_id", productId).limit(1).maybeSingle();
  if (existing) { skip(`Imagen ya existe: ${filename}`); return existing.storage_path; }

  const filePath = path.join(BASE_DIR, "webp", filename);
  if (!fs.existsSync(filePath)) { warn(`Imagen no encontrada: ${filename}`); return null; }

  if (DRY_RUN) { dry(`Subiría imagen: ${filename}`); return null; }

  const buf = fs.readFileSync(filePath);
  const storagePath = `${restaurantId}/${productId}/${Date.now()}.webp`;

  const { error: upErr } = await sb.storage.from("product-images")
    .upload(storagePath, buf, { contentType: "image/webp", upsert: false });
  if (upErr) { warn(`Error subiendo ${filename}: ${upErr.message}`); return null; }

  const { error: dbErr } = await sb.from("product_images").insert({
    product_id: productId, restaurant_id: restaurantId,
    storage_path: storagePath, alt_text: filename.replace(".webp",""), position: 0,
  });
  if (dbErr) { warn(`Error registrando imagen: ${dbErr.message}`); return null; }

  ok(`Imagen: ${filename} → ${storagePath}`);
  return storagePath;
}

async function uploadLogo(restaurantId: string) {
  const { data: cfg } = await sb.from("restaurant_config")
    .select("logo_path").eq("restaurant_id", restaurantId).maybeSingle();
  if (cfg?.logo_path) { skip("Logo ya existe"); return; }

  const logoFile = path.join(BASE_DIR, "logo-pau18k.webp");
  if (!fs.existsSync(logoFile)) { warn("logo-pau18k.webp no encontrado"); return; }
  if (DRY_RUN) { dry("Subiría logo-pau18k.webp"); return; }

  const buf = fs.readFileSync(logoFile);
  const storagePath = `${restaurantId}/logo.webp`;
  const { error: upErr } = await sb.storage.from("restaurant-assets")
    .upload(storagePath, buf, { contentType: "image/webp", upsert: true });
  if (upErr) { warn(`Error subiendo logo: ${upErr.message}`); return; }

  await sb.from("restaurant_config").update({ logo_path: storagePath }).eq("restaurant_id", restaurantId);
  ok(`Logo: ${storagePath}`);
}

// ── Rollback ──────────────────────────────────────────────────────────────────

async function rollback() {
  console.log("\n── ROLLBACK: eliminando todo lo creado para pau18k ──");
  const { data: rest } = await sb.from("restaurants").select("id").eq("slug", SLUG).maybeSingle();
  if (!rest) { console.log("Nada que eliminar (pau18k no existe)"); return; }
  const rid = rest.id as string;

  // Product images → Storage
  const { data: imgs } = await sb.from("product_images").select("storage_path").eq("restaurant_id", rid);
  for (const img of imgs ?? []) {
    await sb.storage.from("product-images").remove([img.storage_path]);
  }

  // Logo
  const { data: cfg } = await sb.from("restaurant_config").select("logo_path").eq("restaurant_id", rid).maybeSingle();
  if (cfg?.logo_path) await sb.storage.from("restaurant-assets").remove([cfg.logo_path]);

  // DB rows (cascades should handle product_images, categories via FK)
  await sb.from("product_images").delete().eq("restaurant_id", rid);
  await sb.from("products").delete().eq("restaurant_id", rid);
  await sb.from("categories").delete().eq("restaurant_id", rid);
  await sb.from("restaurant_config").delete().eq("restaurant_id", rid);
  await sb.from("restaurant_members").delete().eq("restaurant_id", rid);
  await sb.from("restaurants").delete().eq("id", rid);

  ok("Rollback completo — pau18k eliminado");
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  console.log(`\n${"═".repeat(55)}`);
  console.log(`  PAU 18K — Importación ${DRY_RUN ? "(SIMULACIÓN)" : ROLLBACK ? "(ROLLBACK)" : "(REAL)"}`);
  console.log(`${"═".repeat(55)}`);
  console.log(`  Supabase: ${SUPA_URL}\n`);

  if (ROLLBACK) return rollback();

  // 1. Verificar que el slug no está tomado
  if (!DRY_RUN) {
    const { data: taken } = await sb.from("restaurants").select("id").eq("slug", SLUG).maybeSingle();
    if (taken) {
      warn("Slug 'pau18k' ya existe — se actualizarán los datos existentes");
    }
  }

  step("1. Restaurante");
  const restaurantId = await ensureRestaurant();

  step("2. Configuración");
  await seedConfig(restaurantId);

  step("3. Categorías");
  const catMap: Record<string,string> = {};
  for (const cat of CATEGORIES) {
    catMap[cat] = await ensureCategory(restaurantId, cat);
  }

  step("4. Productos (is_published=false — todos en borrador)");
  const productIds: Record<string,string> = {};
  for (const def of PRODUCTS) {
    const catId = catMap[def.categoria];
    productIds[def.sku] = await upsertProduct(restaurantId, catId, def);
  }

  step("5. Imágenes de productos");
  let imgOk = 0, imgFail = 0;
  for (const def of PRODUCTS) {
    const pid = productIds[def.sku];
    if (!pid || pid.startsWith("dry-")) continue;
    const result = await uploadImage(restaurantId, pid, def.imagen_webp);
    if (result) imgOk++; else imgFail++;
  }

  step("6. Logo");
  await uploadLogo(restaurantId);

  // ── Resumen ───────────────────────────────────────────────────────────────
  console.log(`
${"─".repeat(55)}
  PAU 18K — ${DRY_RUN ? "SIMULACIÓN completada" : "Importación completada"}

  Restaurante:    pau18k
  Estado:         BORRADOR (is_published=false en todos los productos)
  Color:          ${PRIMARY_COLOR} (dorado) / BG ${BG_COLOR} (crema)
  WhatsApp:       584245163303
  Instagram:      @by.pau18k
  Checkout:       whatsapp_simple
  Indexado:       NO (borrador)

  Categorías:     Bebés (6) · Adultos (12)
  Productos:      ${PRODUCTS.length} total
    publicado_pdf: ${PRODUCTS.filter(p=>p.tipo_precio==="publicado_pdf").length}
    desde:         ${PRODUCTS.filter(p=>p.tipo_precio==="desde").length}  (precio "desde", ver descripción)
    sujeto cambios:${PRODUCTS.filter(p=>p.tipo_precio==="referencial_sujeto_cambios").length}  (PAU-A09 $320, UI muestra "Precio de referencia")
    consultar:     ${PRODUCTS.filter(p=>p.tipo_precio==="consultar").length}  (PAU-A10, PAU-A11 → base_price_cents=0 → "Precio por confirmar")
  Imágenes:       ${imgOk} OK / ${imgFail} fallidas

  NOTAS IMÁGENES (revisar antes de publicar):
    · Todas son recreaciones con IA — comparar con PDF original.
    · Los balines pueden diferir en tamaño/disposición vs referencia.
    · Las fotos con varias pulseras NO implican venta en set.
    · Guías de colores y dijes son referencias, no productos.

  DATOS PENDIENTES (no publicar sin resolver):
    · Correo del propietario (para vincular acceso al panel)
    · Ciudad y cobertura de delivery
    · Validación de precios vigentes (todos marcados como pendiente)
    · Revisión de cada producto en el panel antes de publicar

  URLs locales:
    Catálogo:  http://localhost:3000/r/pau18k
    Panel:     http://localhost:3000/panel
${"─".repeat(55)}`);
}

main().catch(e => { console.error("FATAL:", e.message); process.exit(1); });
