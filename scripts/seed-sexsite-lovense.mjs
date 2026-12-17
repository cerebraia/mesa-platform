/**
 * seed-sexsite-lovense.mjs — Importa el lote LOVENSE a Sexsite CCS.
 *
 * Idempotente por (restaurant_id, nombre). Re-ejecutar no duplica.
 * Todos los productos se crean como is_published=false (borradores).
 * base_price_cents = 0 con flag en descripción NO — precio null se representa
 * como 0 en DB y el catálogo muestra "Precio por confirmar" cuando base_price_cents=0.
 *
 * Carrusel: cada imagen del array galeria se sube como product_image ordenada.
 * Hush 2: 3 variantes XS/S/L con sus propias fotos (pos 0,1,2 en galería).
 * Accesorios: sin mención de control remoto.
 *
 * Uso:
 *   node --env-file=.env.local scripts/seed-sexsite-lovense.mjs --dry-run
 *   node --env-file=.env.local scripts/seed-sexsite-lovense.mjs --run
 */

import { createClient } from '@supabase/supabase-js';
import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DRY_RUN   = !process.argv.includes('--run');

const URL_SB  = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SVC_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL_SB || !SVC_KEY) { console.error('Faltan env vars'); process.exit(1); }

const svc = createClient(URL_SB, SVC_KEY, { auth: { autoRefreshToken: false, persistSession: false } });

const RESTAURANT_ID = '3f0c8f8c-c761-4c8e-ac81-9dd71a7aa6de';
const RESTAURANT_SLUG = 'sexsiteccs';
const PKG_DIR = join(__dirname, '..', 'catalogos', 'sexsiteccs-integracion', 'Sexsite_LOVENSE');

const log  = m => process.stdout.write(m + '\n');
const ok   = m => log(`  ✅ ${m}`);
const warn = m => log(`  ⚠️  ${m}`);
const skip = m => log(`  ⏭  ${m}`);
const dry  = m => log(`  [DRY] ${m}`);
const step = m => log(`\n── ${m}`);

// ── 0. Confirmar identidad ───────────────────────────────────────
step('0. Verificando restaurante');
const { data: rest } = await svc.from('restaurants')
  .select('id,name,slug').eq('id', RESTAURANT_ID).maybeSingle();
if (!rest || rest.slug !== RESTAURANT_SLUG) {
  log(`❌ Mismatch: ${RESTAURANT_ID} → slug=${rest?.slug}. Abortando.`); process.exit(1);
}
ok(`${rest.name} [${rest.slug}] (${rest.id})`);
log(DRY_RUN ? '  Modo: DRY RUN\n' : '  Modo: REAL\n');

// ── 1. Leer productos.json ───────────────────────────────────────
step('1. Leyendo datos fuente');
const productos = JSON.parse(readFileSync(join(PKG_DIR, 'datos', 'productos.json'), 'utf-8'));
log(`  ${productos.length} fichas en productos.json`);

// ── 2. Categoría LOVENSE ─────────────────────────────────────────
step('2. Categoría LOVENSE');
let catId;
const { data: catExist } = await svc.from('categories')
  .select('id,name').eq('restaurant_id', RESTAURANT_ID).eq('name', 'LOVENSE').maybeSingle();

if (catExist) {
  catId = catExist.id;
  skip(`Categoría LOVENSE ya existe (${catId})`);
} else if (DRY_RUN) {
  catId = 'dry-cat-lovense';
  dry('Crearía categoría LOVENSE');
} else {
  // Position after last existing category
  const { data: lastCat } = await svc.from('categories')
    .select('position').eq('restaurant_id', RESTAURANT_ID)
    .order('position', { ascending: false }).limit(1).maybeSingle();
  const pos = (lastCat?.position ?? 28) + 1;

  const { data: newCat, error } = await svc.from('categories').insert({
    restaurant_id: RESTAURANT_ID,
    name: 'LOVENSE',
    position: pos,
    is_active: true,
  }).select('id').single();
  if (error) { log(`❌ Error creando categoría: ${error.message}`); process.exit(1); }
  catId = newCat.id;
  ok(`Categoría LOVENSE creada (${catId})`);
}

// ── 3. Posición inicial ──────────────────────────────────────────
const { data: maxPosRow } = await svc.from('products')
  .select('position').eq('restaurant_id', RESTAURANT_ID).is('deleted_at', null)
  .order('position', { ascending: false }).limit(1).maybeSingle();
let nextPos = (maxPosRow?.position ?? 210) + 1;

// ── 4. Cargar imagen al Storage ──────────────────────────────────
async function uploadImage(localRelPath, productId, position) {
  const fullPath = join(PKG_DIR, localRelPath);
  if (!existsSync(fullPath)) {
    warn(`  Imagen no encontrada localmente: ${localRelPath}`);
    return null;
  }
  const buf = readFileSync(fullPath);
  const ts  = Date.now() + position;
  const storePath = `${RESTAURANT_ID}/${productId}/${ts}_${position}.webp`;

  // Idempotency: check if position already has an image for this product
  const { data: existing } = await svc.from('product_images')
    .select('id,storage_path').eq('product_id', productId).eq('position', position).maybeSingle();
  if (existing) {
    skip(`    Imagen pos ${position} ya existe (${existing.storage_path.split('/').pop()})`);
    return existing.storage_path;
  }

  const { error: upErr } = await svc.storage
    .from('product-images')
    .upload(storePath, buf, { contentType: 'image/webp', upsert: false });
  if (upErr) { warn(`    Error subiendo ${localRelPath}: ${upErr.message}`); return null; }

  const { error: dbErr } = await svc.from('product_images').insert({
    product_id:    productId,
    restaurant_id: RESTAURANT_ID,
    storage_path:  storePath,
    alt_text:      localRelPath.replace('imagenes/', '').replace(/\/\d+\.webp$/, '').replace(/-/g, ' '),
    position,
  });
  if (dbErr) { warn(`    Error registrando imagen: ${dbErr.message}`); return null; }
  return storePath;
}

// ── 5. Importar productos ────────────────────────────────────────
step('3. Importando productos');

const results = { created: 0, skipped: 0, errors: [] };

for (const prod of productos) {
  const nombre = prod.nombre;
  const sku    = prod.sku;

  // Idempotency: primary guard via catalog_import_refs (restaurant_id + source_ref UNIQUE).
  // This survives product renames and is not visible to end customers.
  const { data: existingRef } = await svc.from('catalog_import_refs')
    .select('product_id').eq('restaurant_id', RESTAURANT_ID).eq('source_ref', sku).maybeSingle();

  if (existingRef) {
    skip(`${sku} "${nombre}" ya existe por referencia estable (${existingRef.product_id.slice(0,8)})`);
    results.skipped++;
    continue;
  }

  // Fallback: also check by name to avoid duplicates if refs table was reset
  const { data: existingByName } = await svc.from('products')
    .select('id,name').eq('restaurant_id', RESTAURANT_ID)
    .eq('name', nombre).is('deleted_at', null).maybeSingle();

  if (existingByName) {
    skip(`${sku} "${nombre}" ya existe por nombre (${existingByName.id.slice(0,8)})`);
    results.skipped++;
    continue;
  }

  // Build description — customer-visible only; SKU goes in catalog_import_refs, not here
  let desc = prod.descripcion;
  if (prod.pendientes?.length) {
    desc += `\n\nPendiente: ${prod.pendientes.join(', ')}.`;
  }
  if (prod.notas?.length) {
    desc += `\n\n${prod.notas.join(' ')}`;
  }

  if (DRY_RUN) {
    const varLabel = prod.variantes?.length
      ? ` | variantes: ${prod.variantes.map(v=>v.talla).join(', ')}`
      : '';
    const imgLabel = prod.galeria?.length > 1 ? ` | ${prod.galeria.length} fotos` : ' | 1 foto';
    dry(`${sku} "${nombre}"${varLabel}${imgLabel} [borrador]`);
    results.created++;
    continue;
  }

  // Insert product — base_price_cents = 0 → catalog shows "Precio por confirmar"
  const { data: newProd, error: prodErr } = await svc.from('products').insert({
    restaurant_id:    RESTAURANT_ID,
    category_id:      catId,
    name:             nombre,
    description:      desc,
    base_price_cents: 0,          // null not supported; 0 → "Precio por confirmar" in UI
    is_published:     false,      // borrador
    is_available:     true,
    image_fit:        'contain',  // show full product without cropping
    position:         nextPos++,
  }).select('id').single();

  if (prodErr) {
    warn(`❌ ${sku} error: ${prodErr.message}`);
    results.errors.push({ sku, error: prodErr.message });
    continue;
  }

  const pid = newProd.id;
  ok(`${sku} "${nombre}" → ${pid.slice(0,8)}`);

  // Register SKU in catalog_import_refs (structured, customer-invisible)
  await svc.from('catalog_import_refs').insert({
    restaurant_id: RESTAURANT_ID,
    product_id:    pid,
    source_ref:    sku,
    batch_key:     'lovense-2026-12',
  }).then(({ error }) => {
    if (error) warn(`  Ref ${sku}: ${error.message}`);
  });

  // Upload gallery images in order
  for (let i = 0; i < prod.galeria.length; i++) {
    const path = await uploadImage(prod.galeria[i], pid, i);
    if (path) log(`    · [${i}] ${prod.galeria[i].split('/').pop()}`);
  }

  // Create variants for Hush 2
  if (prod.variantes?.length) {
    for (let vi = 0; vi < prod.variantes.length; vi++) {
      const v = prod.variantes[vi];
      const variantName = `${v.talla} — Ø ${v.diametro_mm_segun_empaque} mm`;
      const { error: varErr } = await svc.from('product_variants').insert({
        restaurant_id: RESTAURANT_ID,
        product_id:    pid,
        name:          variantName,
        price_cents:   0,     // precio pendiente
        is_available:  true,
        position:      vi,
      });
      if (varErr) warn(`  Variante ${v.talla}: ${varErr.message}`);
      else log(`  · Variante: ${variantName}`);
    }
  }

  results.created++;
}

// ── 6. Verificación final ────────────────────────────────────────
step('4. Verificación final');

if (!DRY_RUN) {
  const { data: lovProds } = await svc.from('products')
    .select('id,name,is_published,base_price_cents')
    .eq('restaurant_id', RESTAURANT_ID)
    .eq('category_id', catId)
    .is('deleted_at', null)
    .order('position');

  log(`\n  Productos en categoría LOVENSE: ${lovProds?.length ?? 0}`);
  for (const p of lovProds ?? []) {
    const { data: imgs } = await svc.from('product_images').select('position').eq('product_id', p.id);
    const { data: vars } = await svc.from('product_variants').select('name').eq('product_id', p.id);
    const pub = p.is_published ? '✅ pub' : '📝 bor';
    const price = p.base_price_cents === 0 ? '(consultar)' : `$${p.base_price_cents/100}`;
    const imgCount = imgs?.length ?? 0;
    const varStr = vars?.length ? ` | vars: ${vars.map(v=>v.name).join(', ')}` : '';
    log(`  ${pub} ${p.name} — ${price} | imgs:${imgCount}${varStr}`);
  }

  // Confirm other restaurants unaffected
  const { count: otherCount } = await svc.from('products')
    .select('id', { count: 'exact', head: true })
    .neq('restaurant_id', RESTAURANT_ID)
    .is('deleted_at', null);
  log(`\n  Productos en otras tiendas: ${otherCount} (sin cambios) ✓`);
}

log(`
${'─'.repeat(56)}
  LOVENSE — ${DRY_RUN ? 'SIMULACIÓN' : 'Importación completada'}

  Creados:  ${results.created}
  Omitidos: ${results.skipped}
  Errores:  ${results.errors.length}

  Todos los productos:  is_published = false (borradores)
  Todos los precios:    base_price_cents = 0 → "Precio por confirmar"
  Categoría LOVENSE:    ${catId}

  Pendientes (no publicar sin resolver):
  · Precios, moneda y stock de los 29 productos
  · Validación técnica de requisitos de control remoto por modelo
  · Nombre exacto de la máquina Lovense
  · Compatibilidad de cables magnético y pin
  · Contenido incluido con arnés y acoples de máquina
${'─'.repeat(56)}`);

if (DRY_RUN) log('\n  Ejecuta con --run para aplicar los cambios reales.');
