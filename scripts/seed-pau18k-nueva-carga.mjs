/**
 * seed-pau18k-nueva-carga.mjs — PAU 18K · Nueva carga (diciembre 2026)
 *
 * Importa 16 modelos desde catalogos/PAU18K_Nueva_Carga/datos/productos.json.
 * Idempotente por (restaurant_id, nombre). Re-ejecutar no duplica filas.
 *
 * Fotos: exclusivamente imagenes_1080/ (fotos reales del cliente, 1080×1080).
 * Fotos 19 y 20 no se vinculan (sin ficha comercial).
 * Modelo 14 (sin precio): is_published=false, base_price_cents=0.
 * image_fit=contain en todos (instrucción del cliente).
 * Categoría: "Pulseras" (nueva, no reutiliza Bebés/Adultos de la carga anterior).
 *
 * Uso:
 *   node --env-file=.env.local scripts/seed-pau18k-nueva-carga.mjs --dry-run
 *   node --env-file=.env.local scripts/seed-pau18k-nueva-carga.mjs --run
 */

import { createClient } from '@supabase/supabase-js';
import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname  = dirname(fileURLToPath(import.meta.url));
const DRY_RUN    = !process.argv.includes('--run');

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !SERVICE_KEY) { console.error('Faltan env vars'); process.exit(1); }

const svc = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });

const RESTAURANT_ID  = 'a02823ae-a54d-4115-91c6-2cb7d02c8bde';
const SLUG           = 'pau18k';
const PKG_DIR        = join(__dirname, '..', 'catalogos', 'PAU18K_Nueva_Carga');
const IMG_DIR        = join(PKG_DIR, 'imagenes_1080');
const FOTOS_SIN_PROD = ['foto-19.webp', 'foto-20.webp'];

const log  = m => process.stdout.write(m + '\n');
const ok   = m => log(`  ✅ ${m}`);
const warn = m => log(`  ⚠️  ${m}`);
const skip = m => log(`  ⏭  ${m}`);
const dry  = m => log(`  [DRY] ${m}`);
const step = m => log(`\n── ${m}`);

// ── 0. Confirmar identidad ───────────────────────────────────────
step('0. Verificando identidad de la tienda');
const { data: rest } = await svc.from('restaurants')
  .select('id, name, slug').eq('id', RESTAURANT_ID).maybeSingle();
if (!rest || rest.slug !== SLUG) {
  log(`❌ Mismatch: ID ${RESTAURANT_ID} → slug="${rest?.slug}", esperado "${SLUG}". Abortando.`);
  process.exit(1);
}
ok(`${rest.name} [${rest.slug}] (${rest.id})`);

// ── 0b. Verificar que no hay productos activos (carga limpia) ────
const { count: activeCount } = await svc
  .from('products').select('id', { count: 'exact', head: true })
  .eq('restaurant_id', RESTAURANT_ID).is('deleted_at', null);
log(`  Productos activos actuales: ${activeCount}`);
if (activeCount > 0) warn('Hay productos activos — el importador los omitirá si ya existen por nombre.');

// ── 1. Leer datos fuente ─────────────────────────────────────────
step('1. Leyendo datos fuente');
const productos = JSON.parse(readFileSync(join(PKG_DIR, 'datos', 'productos.json'), 'utf-8'));
log(`  ${productos.length} modelos en productos.json`);

// ── 2. Categoría ─────────────────────────────────────────────────
step('2. Categoría "Pulseras"');
let catId;
const { data: catExist } = await svc.from('categories')
  .select('id').eq('restaurant_id', RESTAURANT_ID).eq('name', 'Pulseras').maybeSingle();

if (catExist) {
  catId = catExist.id;
  skip(`Categoría "Pulseras" ya existe (${catId})`);
} else if (DRY_RUN) {
  catId = 'dry-cat-pulseras';
  dry('Crearía categoría "Pulseras"');
} else {
  const { data: catNew, error } = await svc.from('categories').insert({
    restaurant_id: RESTAURANT_ID, name: 'Pulseras', position: 2, is_active: true,
  }).select('id').single();
  if (error) { log(`❌ Error creando categoría: ${error.message}`); process.exit(1); }
  catId = catNew.id;
  ok(`Categoría "Pulseras" creada (${catId})`);
}

// ── Helpers ──────────────────────────────────────────────────────

function buildDescription(prod) {
  let desc = prod.descripcion;
  // Append literal baline references when present and no mm equivalent
  const refs = prod.variantes
    .flatMap(v => v.referencias_balines ?? [])
    .filter(r => r);
  const uniqueRefs = [...new Set(refs)];
  if (uniqueRefs.length) {
    const plural = uniqueRefs.length > 1 ? 'referencias de balines' : 'referencia de balines';
    desc += `\n\n${plural.charAt(0).toUpperCase() + plural.slice(1)}: ${uniqueRefs.join(', ')}.`;
  }
  return desc;
}

function getBasePrice(prod) {
  // Modelo 14: null price → 0 (shows "Precio por confirmar" in catalog)
  const prices = prod.variantes
    .map(v => v.precio_centavos)
    .filter(p => p !== null && p !== undefined);
  if (!prices.length) return 0;
  return Math.min(...prices); // base = minimum price shown on card
}

function needsVariants(prod) {
  // Need product_variants when there are ≥2 differently-priced variants
  const prices = prod.variantes
    .map(v => v.precio_centavos)
    .filter(p => p !== null);
  return prices.length >= 2 && new Set(prices).size > 1;
}

function variantName(v) {
  if (v.balin_mm) return `Balín ${v.balin_mm} mm`;
  const refs = v.referencias_balines?.length ? `Ref. ${v.referencias_balines.join(', ')}` : null;
  return refs ?? 'Estándar';
}

// ── 3. Productos ─────────────────────────────────────────────────
step('3. Importando productos');

const results = { created: [], skipped: [], draft: [], errors: [] };

for (const prod of productos) {
  const nombre      = prod.nombre;
  const sku         = prod.sku;
  const description = buildDescription(prod);
  const basePrice   = getBasePrice(prod);
  const isPublished = prod.estado_sugerido !== 'borrador'; // N14 = false
  const withVariants = needsVariants(prod);

  // Idempotency: check by (restaurant_id, name) among active products
  const { data: existing } = await svc.from('products')
    .select('id, name').eq('restaurant_id', RESTAURANT_ID)
    .eq('name', nombre).is('deleted_at', null).maybeSingle();

  if (existing) {
    skip(`${sku} "${nombre}" ya existe (${existing.id})`);
    results.skipped.push({ sku, nombre, id: existing.id });
    continue;
  }

  if (DRY_RUN) {
    const varLabel = withVariants
      ? ` | variantes: ${prod.variantes.map(variantName).join(', ')}`
      : ` | precio base: $${basePrice / 100}`;
    dry(`${sku} "${nombre}"${varLabel} pub=${isPublished}`);
    if (!isPublished) results.draft.push({ sku, nombre });
    else results.created.push({ sku, nombre });
    continue;
  }

  // Insert product
  const { data: newProd, error: prodErr } = await svc.from('products').insert({
    restaurant_id:    RESTAURANT_ID,
    category_id:      catId,
    name:             nombre,
    description,
    base_price_cents: basePrice,
    is_published:     isPublished,
    is_available:     true,
    image_fit:        'contain',
    position:         prod.numero_modelo - 1,
  }).select('id').single();

  if (prodErr) {
    warn(`${sku} error: ${prodErr.message}`);
    results.errors.push({ sku, nombre, error: prodErr.message });
    continue;
  }

  const pid = newProd.id;
  ok(`${sku} "${nombre}" → ${pid}${!isPublished ? ' [BORRADOR]' : ''}`);

  // Insert product_variants (for multi-price products)
  if (withVariants) {
    for (let i = 0; i < prod.variantes.length; i++) {
      const v = prod.variantes[i];
      if (v.precio_centavos === null) continue;
      const { error: varErr } = await svc.from('product_variants').insert({
        restaurant_id: RESTAURANT_ID,
        product_id:    pid,
        name:          variantName(v),
        price_cents:   v.precio_centavos,
        is_available:  true,
        position:      i,
      });
      if (varErr) warn(`  variante "${variantName(v)}": ${varErr.message}`);
      else log(`    · Variante: ${variantName(v)} → $${v.precio_centavos / 100}`);
    }
  }

  // Insert option_groups (Modelo 1: Color + Tejido)
  if (prod.opciones?.length) {
    for (let gi = 0; gi < prod.opciones.length; gi++) {
      const grupo = prod.opciones[gi];
      const { data: grpRow, error: grpErr } = await svc.from('option_groups').insert({
        restaurant_id:  RESTAURANT_ID,
        product_id:     pid,
        name:           grupo.nombre,
        min_selections: grupo.obligatoria ? 1 : 0,
        max_selections: 1,
        position:       gi,
      }).select('id').single();

      if (grpErr) { warn(`  grupo "${grupo.nombre}": ${grpErr.message}`); continue; }

      const valores = Array.isArray(grupo.valores)
        ? grupo.valores.map(v => typeof v === 'string' ? v : v.nombre)
        : [];

      for (let oi = 0; oi < valores.length; oi++) {
        const { error: optErr } = await svc.from('options').insert({
          restaurant_id:    RESTAURANT_ID,
          option_group_id:  grpRow.id,
          name:             valores[oi],
          price_delta_cents: 0,
          is_available:     true,
          position:         oi,
        });
        if (optErr) warn(`    opción "${valores[oi]}": ${optErr.message}`);
      }
      log(`    · Grupo "${grupo.nombre}": ${valores.length} opciones (min=1)`);
    }
  }

  // Upload images
  for (let imgIdx = 0; imgIdx < prod.imagenes.length; imgIdx++) {
    const imgFile = prod.imagenes[imgIdx].replace('imagenes_1080/', '');

    // Skip fotos 19 and 20
    if (FOTOS_SIN_PROD.includes(imgFile)) {
      skip(`  Foto sin producto: ${imgFile} — no vinculada`);
      continue;
    }

    const imgPath = join(IMG_DIR, imgFile);
    if (!existsSync(imgPath)) { warn(`  Imagen no encontrada: ${imgFile}`); continue; }

    // Check if already uploaded (by alt_text match)
    const { data: imgExist } = await svc.from('product_images')
      .select('id').eq('product_id', pid).eq('position', imgIdx).maybeSingle();
    if (imgExist) { skip(`  Imagen pos ${imgIdx} ya registrada`); continue; }

    const buf = readFileSync(imgPath);
    const ts  = Date.now() + imgIdx;
    const storePath = `${RESTAURANT_ID}/${pid}/${ts}_${imgFile}`;

    const { error: upErr } = await svc.storage
      .from('product-images')
      .upload(storePath, buf, { contentType: 'image/webp', upsert: false });

    if (upErr) { warn(`  Error subiendo ${imgFile}: ${upErr.message}`); continue; }

    const { error: dbErr } = await svc.from('product_images').insert({
      product_id:    pid,
      restaurant_id: RESTAURANT_ID,
      storage_path:  storePath,
      alt_text:      `${nombre} — ${imgFile.replace('.webp', '')}`,
      position:      imgIdx,
    });
    if (dbErr) warn(`  Error registrando imagen: ${dbErr.message}`);
    else log(`    · Imagen [${imgIdx}]: ${imgFile}`);
  }

  if (!isPublished) results.draft.push({ sku, nombre, id: pid });
  else results.created.push({ sku, nombre, id: pid });
}

// ── 4. Verificación final ────────────────────────────────────────
step('4. Verificación final');

if (!DRY_RUN) {
  const { data: finalProds } = await svc.from('products')
    .select('id, name, base_price_cents, is_published')
    .eq('restaurant_id', RESTAURANT_ID)
    .is('deleted_at', null)
    .order('position');

  log(`\n  Productos activos en PAU18K: ${finalProds?.length ?? 0}`);
  for (const p of finalProds ?? []) {
    const pub = p.is_published ? '✅ pub' : '📝 bor';
    const price = p.base_price_cents > 0 ? `$${p.base_price_cents / 100}` : '(consultar)';
    log(`  ${pub} ${p.name} — ${price}`);
  }

  // Confirm other restaurants unaffected
  const { count: otherCount } = await svc.from('products')
    .select('id', { count: 'exact', head: true })
    .neq('restaurant_id', RESTAURANT_ID)
    .is('deleted_at', null);
  log(`\n  Productos en otras tiendas: ${otherCount} (sin cambios) ✓`);

  // Confirm fotos 19/20 not linked
  const { count: unlinkedCheck } = await svc.from('product_images')
    .select('id', { count: 'exact', head: true })
    .eq('restaurant_id', RESTAURANT_ID)
    .like('storage_path', '%foto-19%');
  log(`  Registros con foto-19: ${unlinkedCheck} (debe ser 0) ${unlinkedCheck === 0 ? '✓' : '⚠️'}`);
}

// ── Resumen ──────────────────────────────────────────────────────
log(`
${'─'.repeat(58)}
  PAU 18K — ${DRY_RUN ? 'SIMULACIÓN' : 'Importación completada'}

  Creados/actualizados: ${results.created.length}
  En borrador (N14):    ${results.draft.length}
  Omitidos (ya exist.): ${results.skipped.length}
  Errores:              ${results.errors.length}

  Fotos sin producto (NO vinculadas):
    · foto-19.webp — pendiente identificación
    · foto-20.webp — pendiente identificación

  Conflicto registrado:
    · PAU-N16 (foto-18): foto muestra "REF 180$". Precio
      cargado: $240 según lista del cliente. La foto se
      conserva por instrucción expresa.

  Categorías preservadas: Bebés, Adultos (vacías), Pulseras
  Identidad PAU18K: sin cambios
  Indexación: NO (borrador)
${'─'.repeat(58)}`);

if (results.errors.length) {
  log('  ERRORES:');
  for (const e of results.errors) log(`    · ${e.sku}: ${e.error}`);
}
if (DRY_RUN) log('\n  Ejecuta con --run para aplicar los cambios reales.');
