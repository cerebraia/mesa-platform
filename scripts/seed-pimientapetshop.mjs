/**
 * seed-pimientapetshop.mjs — Importa Pimienta Pet Shop como tienda en borrador.
 *
 * Tienda    : Pimienta Pet Shop (slug: pimientapetshop)
 * Productos : 5 fichas, categorías Pecheras / Combos / Collares y correas
 * Estado    : is_published=false en todos los productos (revisar antes de publicar)
 * Imágenes  : 21 composiciones 1080×1080, image_fit=contain (sin recorte)
 * Variantes : tallas por producto (donde aplica); combos sin tallas pendientes
 * Carrito   : whatsapp_simple — mensaje incluye producto, talla, cantidad, total
 *
 * Idempotente: detecta restaurant por slug, productos por nombre exacto.
 * --dry-run simula sin escribir. --rollback elimina todo lo creado.
 *
 * Uso:
 *   node --env-file=.env.local scripts/seed-pimientapetshop.mjs --dry-run
 *   node --env-file=.env.local scripts/seed-pimientapetshop.mjs
 *   node --env-file=.env.local scripts/seed-pimientapetshop.mjs --rollback
 */

import { createClient }                            from '@supabase/supabase-js';
import { readFileSync, existsSync }                from 'fs';
import { join }                                    from 'path';
import { fileURLToPath }                           from 'url';
import { dirname }                                 from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname  = dirname(__filename);

const DRY_RUN  = process.argv.includes('--dry-run');
const ROLLBACK = process.argv.includes('--rollback');

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !SERVICE_KEY) { console.error('❌ Faltan env vars NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY'); process.exit(1); }

const svc = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });

// ── Rutas ─────────────────────────────────────────────────────────────────────

const CATALOG_DIR = join(__dirname, '..', 'catalogos', 'pimientapetshop');
const IMG_DIR     = join(CATALOG_DIR, 'productos');
const BRAND_DIR   = join(CATALOG_DIR, 'branding');

// ── Tienda ────────────────────────────────────────────────────────────────────

const SLUG             = 'pimientapetshop';
const PRIMARY_COLOR    = '#329E9C';   // turquesa del logo
const SECONDARY_COLOR  = '#D88B94';  // rosado del logo
const BG_COLOR         = '#DDF1EF';  // turquesa muy claro

// ── Helpers de precio ─────────────────────────────────────────────────────────

function cents(usd) { return Math.round(usd * 100); }

// ── Definición de productos ───────────────────────────────────────────────────
//
// variants: null = sin selección de talla (combos con talla por confirmar)
//           array = tallas confirmadas, todas al mismo precio base
// images: en orden galería; primer elemento = thumbnail de tarjeta
// image_fit: 'contain' en todos para evitar recorte (fondos blancos)

const PRICE_ROXI     = cents(27);
const PRICE_COMBO_R  = cents(32);
const PRICE_TACTICA  = cents(28);
const PRICE_COMBO_T  = cents(33);
const PRICE_COLLAR   = cents(20);

function tallas(sizes, priceCents) {
  return sizes.map((name, i) => ({ name, price_cents: priceCents, is_available: true, position: i }));
}

const PRODUCTS = [
  {
    sku:        'PIM-01',
    name:       'Pechera Roxi',
    category:   'Pecheras',
    desc:       'Pechera ajustable con asa superior y franja reflectiva. Colores: rosado, menta, beige, morado, azul y negro. Indica el color al escribirnos.',
    price:      PRICE_ROXI,
    variants:   tallas(['M', 'L', 'XL'], PRICE_ROXI),
    images: [
      { file: 'rosado.jpg',  dir: join(IMG_DIR, '01-pechera-roxi'),  alt: 'Pechera Roxi rosado',       pos: 0 },
      { file: 'menta.jpg',   dir: join(IMG_DIR, '01-pechera-roxi'),  alt: 'Pechera Roxi menta',        pos: 1 },
      { file: 'beige.jpg',   dir: join(IMG_DIR, '01-pechera-roxi'),  alt: 'Pechera Roxi beige',        pos: 2 },
      { file: 'morado.jpg',  dir: join(IMG_DIR, '01-pechera-roxi'),  alt: 'Pechera Roxi morado',       pos: 3 },
      { file: 'azul.jpg',    dir: join(IMG_DIR, '01-pechera-roxi'),  alt: 'Pechera Roxi azul',         pos: 4 },
      { file: 'negro.jpg',   dir: join(IMG_DIR, '01-pechera-roxi'),  alt: 'Pechera Roxi negro',        pos: 5 },
    ],
  },
  {
    sku:        'PIM-02',
    name:       'Combo pechera + correa Roxi',
    category:   'Combos',
    desc:       'Pechera Roxi y correa de paseo con mango acolchado. Colores: rosado, beige, negro y morado. Indica talla y color al escribirnos.',
    price:      PRICE_COMBO_R,
    variants:   null,
    images: [
      { file: 'rosado.jpg',  dir: join(IMG_DIR, '02-combo-roxi'),  alt: 'Combo Roxi rosado',  pos: 0 },
      { file: 'beige.jpg',   dir: join(IMG_DIR, '02-combo-roxi'),  alt: 'Combo Roxi beige',   pos: 1 },
      { file: 'negro.jpg',   dir: join(IMG_DIR, '02-combo-roxi'),  alt: 'Combo Roxi negro',   pos: 2 },
      { file: 'morado.jpg',  dir: join(IMG_DIR, '02-combo-roxi'),  alt: 'Combo Roxi morado',  pos: 3 },
    ],
  },
  {
    sku:        'PIM-03',
    name:       'Pechera táctica',
    category:   'Pecheras',
    desc:       'Pechera de estilo táctico con correas ajustables y acolchado interior. Colores: beige, rosado, verde militar, gris, negro y morado. Indica el color al escribirnos.',
    price:      PRICE_TACTICA,
    variants:   tallas(['S', 'M', 'L'], PRICE_TACTICA),
    images: [
      { file: 'rosado.jpg',       dir: join(IMG_DIR, '03-pechera-tactica'),  alt: 'Pechera táctica rosado',        pos: 0 },
      { file: 'beige.jpg',        dir: join(IMG_DIR, '03-pechera-tactica'),  alt: 'Pechera táctica beige',         pos: 1 },
      { file: 'verde-militar.jpg',dir: join(IMG_DIR, '03-pechera-tactica'),  alt: 'Pechera táctica verde militar', pos: 2 },
      { file: 'gris.jpg',         dir: join(IMG_DIR, '03-pechera-tactica'),  alt: 'Pechera táctica gris',          pos: 3 },
      { file: 'negro.jpg',        dir: join(IMG_DIR, '03-pechera-tactica'),  alt: 'Pechera táctica negro',         pos: 4 },
      { file: 'morado.jpg',       dir: join(IMG_DIR, '03-pechera-tactica'),  alt: 'Pechera táctica morado',        pos: 5 },
    ],
  },
  {
    sku:        'PIM-04',
    name:       'Combo pechera táctica + correa paseadora',
    category:   'Combos',
    desc:       'Pechera táctica y correa paseadora a juego. Colores: rosado, beige, negro y morado. Indica talla y color al escribirnos.',
    price:      PRICE_COMBO_T,
    variants:   null,
    images: [
      { file: 'rosado.jpg',  dir: join(IMG_DIR, '04-combo-tactico'),  alt: 'Combo táctico rosado',  pos: 0 },
      { file: 'beige.jpg',   dir: join(IMG_DIR, '04-combo-tactico'),  alt: 'Combo táctico beige',   pos: 1 },
      { file: 'negro.jpg',   dir: join(IMG_DIR, '04-combo-tactico'),  alt: 'Combo táctico negro',   pos: 2 },
      { file: 'morado.jpg',  dir: join(IMG_DIR, '04-combo-tactico'),  alt: 'Combo táctico morado',  pos: 3 },
    ],
  },
  {
    sku:        'PIM-05',
    name:       'Conjunto collar y correa',
    category:   'Collares y correas',
    desc:       'Collar ajustable trenzado y correa con enganche metálico y amortiguador. Disponible en azul.',
    price:      PRICE_COLLAR,
    variants:   tallas(['S', 'M', 'L'], PRICE_COLLAR),
    images: [
      { file: 'azul.jpg',  dir: join(IMG_DIR, '05-collar-correa'),  alt: 'Conjunto collar y correa azul',  pos: 0 },
    ],
  },
];

const CAT_POSITION = { 'Pecheras': 0, 'Combos': 1, 'Collares y correas': 2 };
const CATEGORIES   = [...new Set(PRODUCTS.map(p => p.category))];

// ── Logging ───────────────────────────────────────────────────────────────────

function log(m)  { process.stdout.write(m + '\n'); }
function ok(m)   { log(`  ✅ ${m}`); }
function warn(m) { log(`  ⚠️  ${m}`); }
function skip(m) { log(`  ⏭  ${m}`); }
function info(m) { log(`  ·  ${m}`); }
function step(m) { log(`\n── ${m}`); }
function dry(m)  { log(`  [DRY] ${m}`); }

// ── Core helpers ──────────────────────────────────────────────────────────────

async function ensureRestaurant() {
  const { data } = await svc.from('restaurants').select('id,name,slug,status').eq('slug', SLUG).maybeSingle();
  if (data) { skip(`Restaurante ya existe: ${data.name} (${data.id}) [${data.status}]`); return data.id; }
  if (DRY_RUN) { dry('Crearía restaurante pimientapetshop'); return 'dry-run-rid'; }

  const { data: r, error } = await svc.from('restaurants').insert({
    name: 'Pimienta Pet Shop', slug: SLUG, currency: 'USD',
    timezone: 'America/Caracas', status: 'active',
  }).select('id').single();
  if (error) { log(`❌ Error creando restaurante: ${error.message}`); process.exit(1); }
  ok(`Restaurante creado: ${SLUG} (${r.id})`);
  return r.id;
}

async function seedConfig(rid) {
  if (DRY_RUN) { dry('Crearía restaurant_config con tema turquesa/rosado'); return; }

  const { error } = await svc.from('restaurant_config').upsert({
    restaurant_id:         rid,
    description:           'Accesorios para consentir a tu mascota. Pecheras, correas y collares. Realizamos entregas en Plaza Venezuela y Sambil La Candelaria. También contamos con servicio de delivery.',
    primary_color:         PRIMARY_COLOR,
    secondary_color:       SECONDARY_COLOR,
    background_color:      BG_COLOR,
    phone:                 '+584241399450',
    whatsapp:              '584241399450',
    instagram_url:         'https://www.instagram.com/pimientapetshop/',
    orders_enabled:        true,
    checkout_mode:         'whatsapp_simple',
    show_prices:           true,
    pickup_enabled:        false,
    delivery_enabled:      true,
    is_temporarily_closed: false,
    closed_message:        null,
    seo_title:             'Pimienta Pet Shop | Accesorios para mascotas en Caracas',
    seo_description:       'Pecheras, correas y collares para tu mascota. Entregas en Plaza Venezuela y Sambil La Candelaria. Pago en Bs a tasa BCV.',
    allow_indexing:        false,  // borrador → no indexar hasta publicar
  }, { onConflict: 'restaurant_id' });

  if (error) { log(`❌ Config: ${error.message}`); process.exit(1); }
  ok('Config: turquesa/rosado, whatsapp_simple, delivery habilitado, no indexado');
}

async function ensureCategory(rid, name, pos) {
  const { data } = await svc.from('categories')
    .select('id').eq('restaurant_id', rid).eq('name', name).maybeSingle();
  if (data) { skip(`Categoría existente: ${name}`); return data.id; }
  if (DRY_RUN) { dry(`Crearía categoría: ${name}`); return `dry-cat-${name}`; }

  const { data: c, error } = await svc.from('categories').insert({
    restaurant_id: rid, name, position: pos, is_active: true,
  }).select('id').single();
  if (error) { log(`❌ Categoría ${name}: ${error.message}`); process.exit(1); }
  ok(`Categoría creada: ${name} (pos ${pos})`);
  return c.id;
}

async function upsertProduct(rid, catId, prod, idx) {
  const { data: existing } = await svc.from('products')
    .select('id,name').eq('restaurant_id', rid).eq('name', prod.name).is('deleted_at', null).maybeSingle();

  if (existing) {
    if (!DRY_RUN) {
      await svc.from('products').update({
        category_id:      catId,
        description:      prod.desc,
        base_price_cents: prod.price,
        image_fit:        'contain',
      }).eq('id', existing.id).eq('restaurant_id', rid);
    }
    skip(`Producto ya existe — actualizado: ${prod.name}`);
    return existing.id;
  }

  if (DRY_RUN) {
    dry(`Crearía: ${prod.name} [${prod.sku}] $${prod.price / 100} ${prod.variants ? `· tallas: ${prod.variants.map(v=>v.name).join('/')}` : '· sin tallas'}`);
    return `dry-${prod.sku}`;
  }

  const { data: pid, error } = await svc.rpc('upsert_product_admin', {
    p_restaurant_id: rid,
    p_product: {
      id:               null,
      category_id:      catId,
      name:             prod.name,
      description:      prod.desc,
      base_price_cents: prod.price,
      is_published:     false,   // BORRADOR
      is_available:     true,
      image_fit:        'contain',
      position:         idx + 1,
    },
    p_variants:      prod.variants ?? [],
    p_option_groups: [],
  });

  if (error) { log(`❌ "${prod.name}": ${error.message}`); process.exit(1); }
  ok(`Producto: ${prod.name} [${prod.sku}] $${prod.price / 100}${prod.variants ? ` · ${prod.variants.map(v=>v.name).join('/')}` : ''}`);
  return pid;
}

async function ensureImage(productId, rid, imgDef) {
  const localPath = join(imgDef.dir, imgDef.file);
  if (!existsSync(localPath)) { warn(`Imagen no encontrada: ${localPath}`); return null; }

  const { data: existing } = await svc.from('product_images')
    .select('id,storage_path').eq('product_id', productId).eq('restaurant_id', rid);

  const sanitized = imgDef.file.replace(/\s+/g, '_');
  const alreadyUp = (existing ?? []).some(i =>
    i.storage_path.endsWith(`_${sanitized}`) || i.storage_path.endsWith(`/${sanitized}`),
  );
  if (alreadyUp) { skip(`Imagen ya existe: ${imgDef.file}`); return null; }

  if (DRY_RUN) { info(`[dry-run] upload ${imgDef.file} → pos ${imgDef.pos}`); return 'dry-path'; }

  const buf         = readFileSync(localPath);
  const storagePath = `${rid}/${productId}/${Date.now()}_${sanitized}`;

  const { error: upErr } = await svc.storage.from('product-images')
    .upload(storagePath, buf, { contentType: 'image/jpeg', upsert: false });
  if (upErr) { warn(`Error subiendo ${imgDef.file}: ${upErr.message}`); return null; }

  const { error: dbErr } = await svc.from('product_images').insert({
    product_id:    productId,
    restaurant_id: rid,
    storage_path:  storagePath,
    thumbnail_path: null,
    alt_text:      imgDef.alt,
    position:      imgDef.pos,
  });
  if (dbErr) { warn(`product_images insert: ${dbErr.message}`); return null; }

  ok(`Imagen: ${imgDef.file} → pos ${imgDef.pos}`);
  return storagePath;
}

async function uploadLogo(rid) {
  const { data: cfg } = await svc.from('restaurant_config')
    .select('logo_path').eq('restaurant_id', rid).maybeSingle();
  if (cfg?.logo_path) { skip('Logo ya existe'); return; }

  const logoPath = join(BRAND_DIR, 'logo-original.webp');
  if (!existsSync(logoPath)) { warn('logo-original.webp no encontrado'); return; }
  if (DRY_RUN) { dry('Subiría logo-original.webp'); return; }

  const buf         = readFileSync(logoPath);
  const storagePath = `${rid}/logo.webp`;

  const { error: upErr } = await svc.storage.from('restaurant-assets')
    .upload(storagePath, buf, { contentType: 'image/webp', upsert: true });
  if (upErr) { warn(`Error subiendo logo: ${upErr.message}`); return; }

  await svc.from('restaurant_config').update({ logo_path: storagePath }).eq('restaurant_id', rid);
  ok(`Logo: ${storagePath}`);
}

// ── Rollback ──────────────────────────────────────────────────────────────────

async function rollback() {
  log('\n── ROLLBACK: eliminando todo lo creado para pimientapetshop ──');
  const { data: rest } = await svc.from('restaurants').select('id').eq('slug', SLUG).maybeSingle();
  if (!rest) { log('Nada que eliminar (pimientapetshop no existe)'); return; }
  const rid = rest.id;

  const { data: imgs } = await svc.from('product_images').select('storage_path').eq('restaurant_id', rid);
  for (const img of imgs ?? []) {
    await svc.storage.from('product-images').remove([img.storage_path]);
  }

  const { data: cfg } = await svc.from('restaurant_config').select('logo_path').eq('restaurant_id', rid).maybeSingle();
  if (cfg?.logo_path) await svc.storage.from('restaurant-assets').remove([cfg.logo_path]);

  await svc.from('product_variants').delete().eq('restaurant_id', rid);
  await svc.from('product_images').delete().eq('restaurant_id', rid);
  await svc.from('products').delete().eq('restaurant_id', rid);
  await svc.from('categories').delete().eq('restaurant_id', rid);
  await svc.from('restaurant_config').delete().eq('restaurant_id', rid);
  await svc.from('restaurant_members').delete().eq('restaurant_id', rid);
  await svc.from('restaurants').delete().eq('id', rid);

  ok('Rollback completo — pimientapetshop eliminado');
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  const mode = ROLLBACK ? 'ROLLBACK' : DRY_RUN ? 'SIMULACIÓN' : 'ESCRITURA REAL';
  log(`\n${'═'.repeat(60)}`);
  log(`  Pimienta Pet Shop — Importación ${mode}`);
  log(`${'═'.repeat(60)}`);
  log(`  Supabase: ${SUPABASE_URL}`);
  if (!DRY_RUN && !ROLLBACK) {
    log('  ⚠️  Modo escritura real — 5 s para cancelar...\n');
    await new Promise(r => setTimeout(r, 5000));
  }

  if (ROLLBACK) return rollback();

  step('1. Restaurante');
  const rid = await ensureRestaurant();

  step('2. Configuración');
  await seedConfig(rid);

  step('3. Categorías');
  const catMap = {};
  for (const cat of CATEGORIES) {
    catMap[cat] = await ensureCategory(rid, cat, CAT_POSITION[cat] ?? 99);
  }

  step('4. Productos (is_published=false — todos en borrador)');
  const productIds = {};
  for (const [i, prod] of PRODUCTS.entries()) {
    const catId = catMap[prod.category];
    if (!catId) { warn(`Sin categoría para ${prod.name}`); continue; }
    productIds[prod.sku] = await upsertProduct(rid, catId, prod, i);
  }

  step('5. Imágenes');
  let imgOk = 0, imgFail = 0;
  for (const prod of PRODUCTS) {
    const pid = productIds[prod.sku];
    if (!pid || pid.startsWith('dry-')) continue;
    for (const img of prod.images) {
      const r = await ensureImage(pid, rid, img);
      r ? imgOk++ : imgFail++;
    }
  }

  step('6. Logo');
  await uploadLogo(rid);

  // ── Resumen ───────────────────────────────────────────────────────────────
  const totalImages = PRODUCTS.reduce((acc, p) => acc + p.images.length, 0);
  log(`
${'─'.repeat(60)}
  Pimienta Pet Shop — ${DRY_RUN ? 'SIMULACIÓN completada' : 'Importación completada'}

  Restaurante  : pimientapetshop
  Estado       : BORRADOR (is_published=false en todos los productos)
  Colores      : turquesa ${PRIMARY_COLOR} / rosado ${SECONDARY_COLOR} / BG ${BG_COLOR}
  WhatsApp     : 584241399450
  Instagram    : @pimientapetshop
  Checkout     : whatsapp_simple
  Delivery     : habilitado (Plaza Venezuela · Sambil La Candelaria)
  Indexado     : NO (borrador — activar solo al publicar)

  Categorías   : Pecheras (2) · Combos (2) · Collares y correas (1)
  Productos    : ${PRODUCTS.length} fichas, ${totalImages} imágenes
  Imágenes     : ${imgOk} OK / ${imgFail} advertencias
  image_fit    : contain en todos (fondos blancos, sin recorte)

  NOTAS DE IMÁGENES (revisar antes de publicar):
    · 01-pechera-roxi/azul.jpg — color adyacente visible en borde izquierdo
    · 01-pechera-roxi/negro.jpg — colores adyacentes visibles en bordes
    · 02-combo-roxi — pechera ligeramente recortada en la composición
    · Con image_fit=contain el recorte no empeora en la app; el fondo #FFF cubre
    · Solicitar fotos individuales mejoradas antes de publicar

  DATOS PENDIENTES (no publicar sin resolver):
    · Confirmar tallas disponibles para los combos (PIM-02, PIM-04)
    · Confirmar stock de cada color por producto
    · Revisar imágenes individuales en el panel antes de activar
    · Vincular correo del propietario para acceso al panel

  URLs locales:
    Catálogo : http://localhost:3000/r/pimientapetshop
    Panel    : http://localhost:3000/panel
${'─'.repeat(60)}`);
}

main().catch(e => { log(`\n❌ FATAL: ${e.message}`); process.exit(1); });
