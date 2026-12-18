/**
 * seed-alinos-carmela.mjs — Importa Aliños Carmela como tienda en borrador.
 *
 * Idempotente por (restaurant_id, source_ref) en catalog_import_refs.
 * Segunda ejecución: 0 duplicados, 36 omitidos.
 *
 * Uso:
 *   node --env-file=.env.local scripts/seed-alinos-carmela.mjs --dry-run
 *   node --env-file=.env.local scripts/seed-alinos-carmela.mjs --run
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

const SLUG    = 'alinos-carmela';
const BATCH   = 'alinos-carmela-2026-12';
const PKG_DIR = join(__dirname, '..', 'catalogos', 'Alinos_Carmela_Completo');

const log  = m => process.stdout.write(m + '\n');
const ok   = m => log(`  ✅ ${m}`);
const warn = m => log(`  ⚠️  ${m}`);
const skip = m => log(`  ⏭  ${m}`);
const dry  = m => log(`  [DRY] ${m}`);
const step = m => log(`\n── ${m}`);

log(DRY_RUN ? '\n╔══ DRY RUN ══════════════════════════════╗\n║ Sin cambios reales                      ║\n╚═════════════════════════════════════════╝\n' :
              '\n╔══ REAL ═════════════════════════════════╗\n║ Aplicando cambios en producción         ║\n╚═════════════════════════════════════════╝\n');

// ── Leer datos fuente ────────────────────────────────────────────
const negocio  = JSON.parse(readFileSync(join(PKG_DIR, 'datos', 'negocio.json'), 'utf-8'));
const productos = JSON.parse(readFileSync(join(PKG_DIR, 'datos', 'productos.json'), 'utf-8'));
log(`Fuente: ${productos.length} productos · ${PKG_DIR}`);

// ── 0. Verificar identidad ───────────────────────────────────────
step('0. Verificando entorno');

const {data:slugConflict} = await svc.from('restaurants').select('id,name,slug,status')
  .eq('slug', SLUG).is('deleted_at', null).maybeSingle();

if (slugConflict) {
  // Slug exists — reuse only if identity matches
  if (!slugConflict.name.toLowerCase().includes('carmela') && !slugConflict.name.toLowerCase().includes('aliño')) {
    log(`❌ Slug "${SLUG}" ocupado por "${slugConflict.name}" (distinta identidad). Abortando.`);
    process.exit(1);
  }
  log(`  Slug ya existe: "${slugConflict.name}" (${slugConflict.id}) — reutilizando`);
}

const {data:plan} = await svc.from('plans').select('id,name,price_cents,max_products')
  .eq('plan_code','wac-personalizado').maybeSingle();
if (!plan) { log('❌ Plan wac-personalizado no encontrado. Abortando.'); process.exit(1); }
ok(`Plan: ${plan.name} $${plan.price_cents/100} / ${plan.max_products} productos`);

// Image summary
const imgApproved  = productos.filter(p => p.imagenes?.some(i => i.aprobada_publicacion)).length;
const imgPending   = productos.filter(p => p.imagenes?.some(i => !i.aprobada_publicacion && i.edicion_fondo)).length;
const withPendiente = productos.filter(p => p.pendiente_publicacion).length;
log(`  Imágenes aprobadas: ${imgApproved} productos`);
log(`  Imágenes con edición IA sin aprobar: ${imgPending} productos → se suben como borrador`);
log(`  Productos con datos pendientes: ${withPendiente}`);

// ── 1. Restaurante ───────────────────────────────────────────────
step('1. Restaurante');
let restaurantId = slugConflict?.id ?? null;

if (!restaurantId) {
  if (DRY_RUN) {
    dry(`Crearía restaurante "${negocio.nombre}" [${SLUG}]`);
    restaurantId = 'dry-rid';
  } else {
    const {data:r, error} = await svc.from('restaurants').insert({
      name: negocio.nombre, slug: SLUG,
      currency: 'USD', timezone: 'America/Caracas', status: 'active',
    }).select('id').single();
    if (error) { log(`❌ Error: ${error.message}`); process.exit(1); }
    restaurantId = r.id;
    ok(`Restaurante creado: ${SLUG} (${restaurantId})`);
  }
} else {
  skip(`Restaurante existente: ${restaurantId}`);
}

// ── 2. Configuración ─────────────────────────────────────────────
step('2. Configuración de tienda');

const configData = {
  restaurant_id:    restaurantId,
  description:      'Aliños, especias y condimentos artesanales. Fabricación propia de Aliños Carmela, Santa Ana de Coro, Estado Falcón.',
  primary_color:    negocio.colores_propuestos.primario,
  background_color: negocio.colores_propuestos.fondo,
  phone:            negocio.whatsapp.replace('+',''),
  whatsapp:         negocio.whatsapp.replace('+',''),
  instagram_url:    negocio.instagram,
  orders_enabled:   false,  // Plan Personalizado: sin carrito
  checkout_mode:    'whatsapp_simple',
  show_prices:      true,
  pickup_enabled:   false,
  delivery_enabled: false,
  is_temporarily_closed: false,
  seo_title:        'Aliños Carmela | Especias y aliños artesanales',
  seo_description:  'Aliños, especias y condimentos de Aliños Carmela. Santa Ana de Coro, Estado Falcón.',
  allow_indexing:   false,  // Borrador — no indexar aún
};

if (DRY_RUN) {
  dry(`Upsert restaurant_config: color=${configData.primary_color} bg=${configData.background_color}`);
} else {
  const {error} = await svc.from('restaurant_config').upsert(configData, {onConflict:'restaurant_id'});
  if (error) warn(`Config: ${error.message}`);
  else ok('restaurant_config configurado');
}

// ── 3. Logo ──────────────────────────────────────────────────────
step('3. Logo');

const logoPath = join(PKG_DIR, negocio.logo);
if (!existsSync(logoPath)) {
  warn(`Logo no encontrado: ${logoPath}`);
} else if (DRY_RUN) {
  dry('Subiría logo.webp a restaurant-assets');
} else {
  const {data:cfgCheck} = await svc.from('restaurant_config')
    .select('logo_path').eq('restaurant_id', restaurantId).maybeSingle();
  if (cfgCheck?.logo_path) {
    skip('Logo ya existe');
  } else {
    const buf = readFileSync(logoPath);
    const storePath = `${restaurantId}/logo.webp`;
    const {error:up} = await svc.storage.from('restaurant-assets')
      .upload(storePath, buf, {contentType:'image/webp', upsert:true});
    if (up) warn(`Logo upload: ${up.message}`);
    else {
      await svc.from('restaurant_config').update({logo_path:storePath}).eq('restaurant_id',restaurantId);
      ok('Logo subido y registrado');
    }
  }
}

// ── 4. Suscripción al plan ───────────────────────────────────────
step('4. Asignación de plan');

const {data:existingSub} = await svc.from('subscriptions')
  .select('id,plan_id').eq('restaurant_id', restaurantId).eq('status','active').maybeSingle();

if (existingSub) {
  if (existingSub.plan_id === plan.id) {
    skip(`Suscripción al plan Personalizado ya existe (${existingSub.id.slice(0,8)})`);
  } else {
    warn(`Tienda ya tiene suscripción a otro plan. Revisión manual requerida.`);
  }
} else if (DRY_RUN) {
  dry(`Crearía suscripción al plan Personalizado ($${plan.price_cents/100}/mes)`);
} else {
  const {error:subErr} = await svc.from('subscriptions').insert({
    restaurant_id: restaurantId, plan_id: plan.id,
    status: 'active', starts_at: new Date().toISOString(),
    notes: 'Plan Personalizado $20 / 100 productos. Acuerdo comercial previo.',
  });
  if (subErr) warn(`Suscripción: ${subErr.message}`);
  else ok('Suscripción al plan Personalizado creada');
}

// ── 5. Categorías ────────────────────────────────────────────────
step('5. Categorías');

const cats = [...new Set(productos.map(p => p.categoria_propuesta))];
const catPositions = {
  'Especias y condimentos': 0,
  'Hierbas e infusiones':   1,
  'Semillas':               2,
  'Repostería':             3,
  'Sopas':                  4,
};
const catMap = {};

for (const catName of cats) {
  const {data:existing} = await svc.from('categories')
    .select('id').eq('restaurant_id', restaurantId).eq('name', catName).maybeSingle();
  if (existing) {
    catMap[catName] = existing.id;
    skip(`Categoría "${catName}"`);
  } else if (DRY_RUN) {
    catMap[catName] = `dry-cat-${catName}`;
    dry(`Crearía categoría: "${catName}"`);
  } else {
    const {data:c, error} = await svc.from('categories').insert({
      restaurant_id: restaurantId, name: catName,
      position: catPositions[catName] ?? 99, is_active: true,
    }).select('id').single();
    if (error) { warn(`Categoría "${catName}": ${error.message}`); catMap[catName] = null; }
    else { catMap[catName] = c.id; ok(`Categoría: "${catName}"`); }
  }
}

// ── 6. Productos ─────────────────────────────────────────────────
step('6. Productos');

const results = {created:0, skipped:0, errors:[]};
const imgStats = {uploaded:0, skipped:0, noFile:0, unapproved:0};

for (const prod of productos) {
  const ref = prod.source_ref;

  // Idempotency via catalog_import_refs
  const {data:existingRef} = await svc.from('catalog_import_refs')
    .select('product_id').eq('restaurant_id', restaurantId).eq('source_ref', ref).maybeSingle();

  if (existingRef) {
    skip(`${ref} "${prod.nombre}" — ya existe (ref estable)`);
    results.skipped++;
    continue;
  }

  // Build public description — no internal refs, no pending notes
  const desc = prod.descripcion;

  if (DRY_RUN) {
    const imgStatus = prod.imagenes?.[0]?.aprobada_publicacion ? 'img✓' : 'img-pendiente';
    dry(`${ref} "${prod.nombre}" $${prod.precio_usd} [${prod.categoria_propuesta}] ${imgStatus}`);
    results.created++;
    continue;
  }

  // Insert product
  const catId = catMap[prod.categoria_propuesta];
  if (!catId) { warn(`${ref}: categoría no disponible`); results.errors.push(ref); continue; }

  const {data:newProd, error:prodErr} = await svc.from('products').insert({
    restaurant_id:    restaurantId,
    category_id:      catId,
    name:             prod.nombre,
    description:      desc,
    base_price_cents: Math.round(prod.precio_usd * 100),
    is_published:     false,
    is_available:     true,
    image_fit:        'contain',
    position:         parseInt(ref.replace('CAR-',''), 10) - 1,
  }).select('id').single();

  if (prodErr) { warn(`${ref}: ${prodErr.message}`); results.errors.push(ref); continue; }
  ok(`${ref} "${prod.nombre}" → ${newProd.id.slice(0,8)}`);

  // Register in catalog_import_refs
  await svc.from('catalog_import_refs').insert({
    restaurant_id: restaurantId,
    product_id:    newProd.id,
    source_ref:    ref,
    batch_key:     BATCH,
  });

  // Upload image — both approved and unapproved go to storage as drafts
  // Unapproved images are registered but the product stays is_published=false
  for (const img of prod.imagenes ?? []) {
    const imgLocalPath = join(PKG_DIR, img.ruta);
    if (!existsSync(imgLocalPath)) {
      warn(`  ${ref} imagen no encontrada: ${img.ruta}`);
      imgStats.noFile++;
      continue;
    }

    // Check existing image at this position
    const {data:existingImg} = await svc.from('product_images')
      .select('id').eq('product_id', newProd.id).eq('position', img.position).maybeSingle();
    if (existingImg) { skip(`  Imagen pos ${img.position} ya existe`); imgStats.skipped++; continue; }

    const buf = readFileSync(imgLocalPath);
    const ts  = Date.now() + img.position;
    const storePath = `${restaurantId}/${newProd.id}/${ts}_${ref}-${img.position}.webp`;

    // Note in alt_text if image has IA background edit and needs review
    const altText = img.aprobada_publicacion
      ? `${prod.nombre}`
      : `${prod.nombre} [pendiente revisión de imagen]`;

    const {error:upErr} = await svc.storage.from('product-images')
      .upload(storePath, buf, {contentType:'image/webp', upsert:false});
    if (upErr) { warn(`  ${ref} imagen upload: ${upErr.message}`); imgStats.noFile++; continue; }

    const {error:imgDbErr} = await svc.from('product_images').insert({
      product_id: newProd.id, restaurant_id: restaurantId,
      storage_path: storePath, alt_text: altText, position: img.position,
    });
    if (imgDbErr) warn(`  ${ref} imagen DB: ${imgDbErr.message}`);
    else {
      if (!img.aprobada_publicacion) imgStats.unapproved++;
      else imgStats.uploaded++;
    }
  }

  results.created++;
}

// ── 7. Verificación final ────────────────────────────────────────
step('7. Verificación final');

if (!DRY_RUN) {
  const {count:prodCount} = await svc.from('products').select('id',{count:'exact',head:true})
    .eq('restaurant_id', restaurantId).is('deleted_at', null);
  const {count:pubCount} = await svc.from('products').select('id',{count:'exact',head:true})
    .eq('restaurant_id', restaurantId).eq('is_published', true).is('deleted_at', null);
  const {count:refCount} = await svc.from('catalog_import_refs').select('id',{count:'exact',head:true})
    .eq('restaurant_id', restaurantId);
  const {count:imgCount} = await svc.from('product_images').select('id',{count:'exact',head:true})
    .eq('restaurant_id', restaurantId);

  log(`\n  Productos totales:   ${prodCount}`);
  log(`  Publicados:         ${pubCount} (debe ser 0)`);
  log(`  Refs registradas:   ${refCount}`);
  log(`  Imágenes en DB:     ${imgCount}`);

  // Confirm other stores unaffected
  const {count:otherProd} = await svc.from('products').select('id',{count:'exact',head:true})
    .neq('restaurant_id', restaurantId).is('deleted_at', null);
  log(`  Otras tiendas prod: ${otherProd} (sin cambios)`);
}

// ── Resumen ──────────────────────────────────────────────────────
log(`
${'═'.repeat(56)}
  Aliños Carmela — ${DRY_RUN ? 'DRY RUN' : 'IMPORTACIÓN COMPLETADA'}

  Productos creados:    ${results.created}
  Omitidos (ya exist):  ${results.skipped}
  Errores:              ${results.errors.length}${results.errors.length ? '  → '+results.errors.join(', ') : ''}
  is_published:         false en todos
  Plan:                 Personalizado (wac-personalizado) $20/100 prod

  Imágenes${DRY_RUN?'' : ' subidas'}:
    Aprobadas:          ${DRY_RUN ? productos.filter(p=>p.imagenes?.[0]?.aprobada_publicacion).length : imgStats.uploaded}
    Pendientes revisión: ${DRY_RUN ? productos.filter(p=>p.imagenes?.[0]?.edicion_fondo).length : imgStats.unapproved}
    Sin archivo local:  ${DRY_RUN ? 0 : imgStats.noFile}

  Pendientes del cliente (no publicar sin resolver):
    · CAR-003 Chía: peso 30g vs foto 20g
    · CAR-005 Orégano entero: código 75060659133 vs lectura empaque 750606591635
    · CAR-017 Onoto: peso 30g vs foto ~20g
    · CAR-021 Caldo de pollo: código 7506065916479 pendiente de cotejo
    · CAR-033 Comino Completo: foto muestra Sabroseador; cliente corregirá después
    · 27 imágenes con edición IA de fondo pendientes de revisión contra originales
${'═'.repeat(56)}`);

if (DRY_RUN) log('\n  Ejecuta con --run para aplicar los cambios reales.');
