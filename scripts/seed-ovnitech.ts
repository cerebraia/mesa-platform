/**
 * seed-ovnitech.ts
 * Importa OVNITECH como negocio real en Mesa / Wa Catalog.
 *
 * Modalidad: Catálogo comercial con carrito + pedidos por WhatsApp (checkout_mode = 'whatsapp_simple')
 * Idempotente: puede ejecutarse varias veces sin duplicados.
 *
 * Uso:
 *   npx tsx scripts/seed-ovnitech.ts
 *
 * Requiere en .env.local:
 *   NEXT_PUBLIC_SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY
 */

import * as fs   from "fs";
import * as path from "path";
import { createClient } from "@supabase/supabase-js";

// ── Env ──────────────────────────────────────────────────────────────────────

const envContent = fs.existsSync(".env.local")
  ? fs.readFileSync(".env.local", "utf-8")
  : "";
for (const line of envContent.split("\n")) {
  const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const SUPA_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SVC_KEY  = process.env.SUPABASE_SERVICE_ROLE_KEY!;

if (!SUPA_URL || !SVC_KEY) {
  console.error("Faltan NEXT_PUBLIC_SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY"); process.exit(1);
}

const sb = createClient(SUPA_URL, SVC_KEY, { auth: { persistSession: false } });

// ── Logging ───────────────────────────────────────────────────────────────────

function ok(msg: string)   { console.log(`  ✓ ${msg}`); }
function warn(msg: string) { console.log(`  ⚠ ${msg}`); }
function step(msg: string) { console.log(`\n── ${msg}`); }
function info(msg: string) { console.log(`  · ${msg}`); }

// ── Configuración del negocio ──────────────────────────────────────────────────

const SLUG        = "ovnitech";
const OWNER_EMAIL = "lfefl1998@gmail.com";

// Identidad visual OVNITECH
const PRIMARY_COLOR   = "#00C8ED";
const SECONDARY_COLOR = "#A020F0";

const BUSINESS_WA = "+584148057192";

// Ruta base de las fotografías locales
const PHOTOS_DIR = path.join(
  process.env.HOME ?? "",
  "Documents/Catalogos/3. Ovni Tech/1. Fotos",
);

// Logo del comercio
const LOGO_PATH = path.join(
  PHOTOS_DIR,
  "Imagen de ChatGPT 3 dic 2026, 12_26_13 a.m.webp",
);

// ── Mapeo de fotografías a productos ──────────────────────────────────────────
// Cada entrada: local_filename (relativo a PHOTOS_DIR), ext

const PRODUCTS_DEF = [
  {
    stable_key:  "ovnitech-001-forros-silicona-android",
    name:        "Forros de silicona para Android",
    category:    "Forros para Android",
    description: "Forros de silicona con acabado suave para proteger tu smartphone Android. Consulta disponibilidad para tu modelo.",
    price_usd:   10.00,
    position:    0,
    local_image: "Fundas Android de silicona coloridas-1.png",
    image_ext:   "png",
  },
  {
    stable_key:  "ovnitech-002-forros-spigen-iphone",
    name:        "Forros Spigen para iPhone",
    category:    "Forros para iPhone",
    description: "Forros Spigen para proteger tu iPhone con estilo. Consulta los modelos disponibles.",
    price_usd:   15.00,
    position:    0,
    local_image: "Fundas Spigen en fila sobre fondo blanco-2.png",
    image_ext:   "png",
  },
  {
    stable_key:  "ovnitech-003-forros-acrilicos-iphone",
    name:        "Forros acrílicos para iPhone",
    category:    "Forros para iPhone",
    description: "Forros acrílicos que permiten conservar la apariencia de tu iPhone mientras proteges tu equipo.",
    price_usd:   20.00,
    position:    1,
    local_image: "Fundas transparentes con anillos MagSafe coloridos-3.png",
    image_ext:   "png",
  },
  {
    stable_key:  "ovnitech-004-forros-360-android",
    name:        "Forros 360 para Android",
    category:    "Forros para Android",
    description: "Forros con diseño de protección envolvente para smartphones Android. Consulta compatibilidad.",
    price_usd:   15.00,
    position:    1,
    local_image: "Set de funda transparente 360° para smartphone-4.png",
    image_ext:   "png",
  },
  {
    stable_key:  "ovnitech-005-forros-brillantes-iphone",
    name:        "Forros con protector de cámaras brillante para iPhone",
    category:    "Forros para iPhone",
    description: "Forros con detalles brillantes y protector de cámaras para darle un estilo diferente a tu iPhone.",
    price_usd:   20.00,
    position:    2,
    local_image: "Funda Transparente con Brillos Morados-5.png",
    image_ext:   "png",
  },
  {
    stable_key:  "ovnitech-006-forros-ocean-color-iphone",
    name:        "Forros Ocean Color para iPhone",
    category:    "Forros para iPhone",
    description: "Forros con diseños inspirados en el océano, ideales para personalizar tu iPhone.",
    price_usd:   20.00,
    position:    3,
    local_image: "Funda de iPhone con ondas oceánicas-6.png",
    image_ext:   "png",
  },
  {
    stable_key:  "ovnitech-007-forros-ahumados-iphone",
    name:        "Forros ahumados para iPhone",
    category:    "Forros para iPhone",
    description: "Forros con acabado translúcido ahumado y diseño moderno para tu iPhone.",
    price_usd:   20.00,
    position:    4,
    local_image: "Funda Negra Minimalista de Teléfono-1.png",
    image_ext:   "png",
  },
  {
    stable_key:  "ovnitech-008-vidrios-templados",
    name:        "Vidrios templados antiespías y transparentes",
    category:    "Protectores de pantalla",
    description: "Protectores de pantalla disponibles en versiones transparentes y antiespías. Consulta disponibilidad para tu dispositivo.",
    price_usd:   10.00,
    position:    0,
    local_image: "Exhibición de fundas y protectores de cámara-5.png",
    image_ext:   "png",
  },
  {
    stable_key:  "ovnitech-009-wutax-samsung-s26-ultra",
    name:        "Forros Wutax originales para Samsung S26 Ultra",
    category:    "Forros para Android",
    description: "Forros originales Wutax para Samsung Galaxy S26 Ultra, con diseño protector y acabado moderno.",
    price_usd:   25.00,
    position:    2,
    local_image: "Fundas de smartphone resistentes en exhibición-4.png",
    image_ext:   "png",
  },
  {
    stable_key:  "ovnitech-010-wutax-iphone-17-pro-max",
    name:        "Forros Wutax originales para iPhone 17 Pro Max",
    category:    "Forros para iPhone",
    description: "Forros originales Wutax diseñados para iPhone 17 Pro Max.",
    price_usd:   25.00,
    position:    5,
    local_image: "Carcasa transparente con aro MagSafe-3.png",
    image_ext:   "png",
  },
  {
    stable_key:  "ovnitech-011-forros-beats-iphone",
    name:        "Forros Beats para iPhone",
    category:    "Forros para iPhone",
    description: "Forros Beats con diseño moderno y diferentes acabados. Consulta disponibilidad para tu iPhone.",
    price_usd:   20.00,
    position:    6,
    local_image: "Funda negra resistente para iPhone-2.png",
    image_ext:   "png",
  },
  {
    stable_key:  "ovnitech-012-forros-geap-colors-iphone",
    name:        "Forros Geap Colors para iPhone",
    category:    "Forros para iPhone",
    description: "Forros Geap Colors con diferentes combinaciones de colores para personalizar tu iPhone.",
    price_usd:   20.00,
    position:    7,
    local_image: "Fila de fundas MagSafe multicolor-6.png",
    image_ext:   "png",
  },
] as const;

const CATEGORY_ORDER: Record<string, number> = {
  "Forros para iPhone":    0,
  "Forros para Android":   1,
  "Protectores de pantalla": 2,
};

// ── 1. Usuario propietario ────────────────────────────────────────────────────

async function ensureOwnerUser(): Promise<string> {
  const { data: listData } = await sb.auth.admin.listUsers({ perPage: 100 });
  const existing = listData?.users?.find(u => u.email === OWNER_EMAIL);
  if (existing) {
    ok(`Usuario existente: ${OWNER_EMAIL} (${existing.id})`);
    return existing.id;
  }

  const tempPassword = `Ovni${Date.now()}!`;
  const { data, error } = await sb.auth.admin.createUser({
    email:         OWNER_EMAIL,
    password:      tempPassword,
    email_confirm: true,
  });
  if (error || !data.user) {
    console.error("Error creando usuario:", error?.message); process.exit(1);
  }
  ok(`Usuario creado: ${OWNER_EMAIL} (${data.user.id})`);
  warn(`Contraseña temporal: ${tempPassword} — cambiar desde Supabase Dashboard o /login`);
  return data.user.id;
}

// ── 2. Restaurante ─────────────────────────────────────────────────────────────

async function ensureRestaurant(): Promise<string> {
  const { data: existing } = await sb.from("restaurants")
    .select("id,name,slug").eq("slug", SLUG).maybeSingle();
  if (existing) {
    ok(`Negocio existente: ${existing.name} (${existing.id})`);
    return existing.id as string;
  }

  const { data, error } = await sb.from("restaurants").insert({
    name:     "OVNITECH",
    slug:     SLUG,
    currency: "USD",
    timezone: "America/Caracas",
    status:   "active",
  }).select("id").single();
  if (error) { console.error("Error creando negocio:", error.message); process.exit(1); }
  ok(`Negocio creado: ovnitech (${data.id})`);
  return data.id as string;
}

// ── 3. Membresía owner ────────────────────────────────────────────────────────

async function ensureMembership(restaurantId: string, userId: string) {
  const { data: existing } = await sb.from("restaurant_members")
    .select("id").eq("restaurant_id", restaurantId).eq("user_id", userId).maybeSingle();
  if (existing) { ok(`Membresía owner ya existe: ${OWNER_EMAIL}`); return; }

  const { error } = await sb.from("restaurant_members").insert({
    restaurant_id: restaurantId,
    user_id:       userId,
    role:          "owner",
    status:        "active",
  });
  if (error) { console.error("Error asignando owner:", error.message); process.exit(1); }
  ok(`Membresía owner asignada: ${OWNER_EMAIL} → ovnitech`);
}

// ── 4. Configuración del negocio ───────────────────────────────────────────────

async function seedConfig(restaurantId: string) {
  const { error } = await sb.from("restaurant_config").upsert({
    restaurant_id:       restaurantId,
    description:         "Encuentra accesorios para iPhone y Android, forros, protectores de cámaras y vidrios templados. Protege tu equipo con estilo. Visítanos en City Market, Caracas.",
    primary_color:       PRIMARY_COLOR,
    secondary_color:     SECONDARY_COLOR,
    font_family:         "Poppins",
    phone:               BUSINESS_WA,
    whatsapp:            BUSINESS_WA,
    instagram_url:       "https://www.instagram.com/ovnitech2026/",
    pickup_enabled:      false,
    delivery_enabled:    false,
    is_temporarily_closed: false,
    closed_message:      null,
    orders_enabled:      true,
    checkout_mode:       "whatsapp_simple",
    show_prices:         true,
    seo_title:           "OVNITECH | Accesorios para iPhone y Android en Caracas",
    seo_description:     "Encuentra forros para iPhone y Android, protectores de cámaras y vidrios templados en OVNITECH. Visítanos en City Market, Caracas, y realiza tu pedido por WhatsApp.",
    allow_indexing:      true,
  }, { onConflict: "restaurant_id" });
  if (error) { console.error("Error en config:", error.message); process.exit(1); }
  ok("Config guardada — WhatsApp checkout, colores OVNITECH, SEO configurado");
}

// ── 5. Categorías ──────────────────────────────────────────────────────────────

async function ensureCategory(
  restaurantId: string, name: string, position: number,
): Promise<string> {
  const { data: existing } = await sb.from("categories")
    .select("id").eq("restaurant_id", restaurantId).eq("name", name).maybeSingle();
  if (existing) { ok(`Categoría existente: ${name}`); return existing.id as string; }

  const { data, error } = await sb.from("categories").insert({
    restaurant_id: restaurantId,
    name,
    position,
    is_active: true,
  }).select("id").single();
  if (error) { console.error(`Error en categoría ${name}:`, error.message); process.exit(1); }
  ok(`Categoría creada: ${name}`);
  return data.id as string;
}

// ── 6. Productos ──────────────────────────────────────────────────────────────

async function upsertProduct(
  restaurantId: string,
  catId: string,
  def: typeof PRODUCTS_DEF[number],
): Promise<string> {
  const { data: existing } = await sb.from("products")
    .select("id").eq("restaurant_id", restaurantId).eq("name", def.name).maybeSingle();

  const price_cents = Math.round(def.price_usd * 100);

  if (existing) {
    await sb.from("products").update({
      category_id:      catId,
      description:      def.description,
      base_price_cents: price_cents,
      is_published:     true,
      is_available:     true,
      position:         def.position,
    }).eq("id", existing.id);
    ok(`Producto actualizado: ${def.name} ($${def.price_usd})`);
    return existing.id as string;
  }

  const { data, error } = await sb.from("products").insert({
    restaurant_id:    restaurantId,
    category_id:      catId,
    name:             def.name,
    description:      def.description,
    base_price_cents: price_cents,
    is_published:     true,
    is_available:     true,
    position:         def.position,
  }).select("id").single();
  if (error) { console.error(`Error en producto ${def.name}:`, error.message); process.exit(1); }
  ok(`Producto creado: ${def.name} ($${def.price_usd})`);
  return data.id as string;
}

// ── 7. Subir imagen de producto a Storage ─────────────────────────────────────

async function uploadProductImage(
  restaurantId: string,
  productId: string,
  def: typeof PRODUCTS_DEF[number],
): Promise<string | null> {
  const { data: existingImg } = await sb.from("product_images")
    .select("id,storage_path").eq("product_id", productId).limit(1).maybeSingle();
  if (existingImg) {
    info(`Imagen ya existe para ${def.name}: ${existingImg.storage_path}`);
    return existingImg.storage_path;
  }

  const imagePath = path.join(PHOTOS_DIR, def.local_image);
  if (!fs.existsSync(imagePath)) {
    warn(`Imagen no encontrada: ${imagePath} — producto marcado sin imagen`);
    return null;
  }

  const buf = fs.readFileSync(imagePath);
  const ts  = Date.now();
  const storagePath = `${restaurantId}/${productId}/${ts}.${def.image_ext}`;
  const ext = def.image_ext as string;
  const contentType = ext === "webp" ? "image/webp"
    : ext === "png" ? "image/png"
    : "image/jpeg";

  const { error: uploadErr } = await sb.storage
    .from("product-images")
    .upload(storagePath, buf, { contentType, upsert: false });

  if (uploadErr) {
    warn(`Error subiendo imagen ${def.name}: ${uploadErr.message}`);
    return null;
  }

  const { error: dbErr } = await sb.from("product_images").insert({
    product_id:    productId,
    restaurant_id: restaurantId,
    storage_path:  storagePath,
    alt_text:      def.name,
    position:      0,
  });
  if (dbErr) { warn(`Error registrando imagen ${def.name}: ${dbErr.message}`); return null; }

  ok(`Imagen subida: ${storagePath}`);
  return storagePath;
}

// ── 8. Subir logo ─────────────────────────────────────────────────────────────

async function uploadLogo(restaurantId: string) {
  const { data: cfg } = await sb.from("restaurant_config")
    .select("logo_path").eq("restaurant_id", restaurantId).maybeSingle();
  if (cfg?.logo_path) {
    info(`Logo ya existe: ${cfg.logo_path}`);
    return;
  }

  if (!fs.existsSync(LOGO_PATH)) {
    warn(`Logo no encontrado en ${LOGO_PATH} — omitido`);
    return;
  }

  const buf        = fs.readFileSync(LOGO_PATH);
  const storagePath = `${restaurantId}/logo.webp`;

  // restaurant-assets bucket (mismo que otros comercios)
  const { error: uploadErr } = await sb.storage
    .from("restaurant-assets")
    .upload(storagePath, buf, { contentType: "image/webp", upsert: true });

  if (uploadErr) {
    warn(`Error subiendo logo: ${uploadErr.message}`);
    return;
  }

  const { error: updErr } = await sb.from("restaurant_config")
    .update({ logo_path: storagePath })
    .eq("restaurant_id", restaurantId);
  if (updErr) { warn(`Error actualizando logo_path: ${updErr.message}`); return; }

  ok(`Logo subido: ${storagePath}`);
}

// ── Main ───────────────────────────────────────────────────────────────────────

async function main() {
  console.log("\n╔══════════════════════════════════════════╗");
  console.log("║   Seed: OVNITECH → Mesa / Wa Catalog     ║");
  console.log("╚══════════════════════════════════════════╝");
  console.log(`Supabase: ${SUPA_URL}\n`);

  step("1. Usuario propietario");
  const userId = await ensureOwnerUser();

  step("2. Negocio");
  const restaurantId = await ensureRestaurant();

  step("3. Membresía owner");
  await ensureMembership(restaurantId, userId);

  step("4. Configuración del negocio");
  await seedConfig(restaurantId);

  step("5. Categorías");
  const catMap: Record<string, string> = {};
  for (const [catName, pos] of Object.entries(CATEGORY_ORDER)) {
    catMap[catName] = await ensureCategory(restaurantId, catName, pos);
  }

  step("6. Productos");
  const productIds: Record<string, string> = {};
  for (const def of PRODUCTS_DEF) {
    const catId = catMap[def.category];
    if (!catId) { warn(`Categoría no encontrada: ${def.category}`); continue; }
    productIds[def.name] = await upsertProduct(restaurantId, catId, def);
  }

  step("7. Imágenes de productos");
  let imagesOk   = 0;
  let imagesFail = 0;
  for (const def of PRODUCTS_DEF) {
    const productId = productIds[def.name];
    if (!productId) continue;
    const result = await uploadProductImage(restaurantId, productId, def);
    if (result) imagesOk++; else imagesFail++;
  }

  step("8. Logo del comercio");
  await uploadLogo(restaurantId);

  // ── Resumen ───────────────────────────────────────────────────────────────
  console.log(`
╔══════════════════════════════════════════════════════════════════╗
║   OVNITECH — Importación completada                              ║
╚══════════════════════════════════════════════════════════════════╝

Negocio:        OVNITECH
Slug:           ovnitech
Restaurant ID:  ${restaurantId}
Owner:          ${OWNER_EMAIL} (${userId})
Modalidad:      Carrito + pedidos por WhatsApp (checkout_mode = whatsapp_simple)
Color primario: ${PRIMARY_COLOR}
Color secundario: ${SECONDARY_COLOR}
Tipografía:     Poppins
WhatsApp:       ${BUSINESS_WA}
Instagram:      https://www.instagram.com/ovnitech2026/
Ubicación:      C.C. City Market, Caracas, Venezuela.

Categorías (3):
  · Forros para iPhone
  · Forros para Android
  · Protectores de pantalla

Productos importados (${PRODUCTS_DEF.length}):
  01. Forros de silicona para Android          $10
  02. Forros Spigen para iPhone                $15
  03. Forros acrílicos para iPhone             $20
  04. Forros 360 para Android                  $15
  05. Forros brillantes para iPhone            $20
  06. Forros Ocean Color para iPhone           $20
  07. Forros ahumados para iPhone              $20
  08. Vidrios templados antiespías             $10
  09. Forros Wutax Samsung S26 Ultra           $25
  10. Forros Wutax iPhone 17 Pro Max           $25
  11. Forros Beats para iPhone                 $20
  12. Forros Geap Colors para iPhone           $20

Imágenes:       ${imagesOk} OK, ${imagesFail} sin imagen

URLs locales:
  Catálogo público: http://localhost:3000/r/ovnitech
  Panel (owner):    http://localhost:3000/panel
                    (ingresar como ${OWNER_EMAIL})

Pendientes:
  · Verificar subdominio ovnitech.wacatalogo.com en Railway/DNS
  · Ajustar header_gradient si se desea degradado personalizado (cyan→morado)
  · Validar visualmente cada imagen en el catálogo antes de publicar
`);
}

main().catch(e => { console.error(e); process.exit(1); });
