/**
 * seed-baruj.mjs — Importa BARUJ HASHEN YESHUA, C.A. en WaCatalog.
 *
 * Idempotente: (restaurant_id, source_ref) en catalog_import_refs.
 * Segunda ejecución: 0 duplicados, todos omitidos.
 *
 * Reglas de negocio:
 *   - 285 productos publicados (is_published=true), orders_enabled=true.
 *   - Dos listas de precios: USD (base_price_cents) y EUR (alt_price_cents).
 *   - Precios EUR ausentes → alt_price_cents=null → UI muestra "Consultar".
 *   - 232 imágenes reales + 53 con placeholder autorizado (imagen-pendiente.webp).
 *   - 4 vendedores de WhatsApp; selección obligatoria en checkout.
 *   - checkout_mode=whatsapp_simple, sells_by_weight=false.
 *   - Plan wac-ventas ($35) o wac-negocio ($60) si existe, si no crear baruj-full-50.
 *   - ARO2641 tiene 2 presentaciones legítimas (azul + rojo) con ref distinta.
 *   - Logo con fondo blanco opaco conservado.
 *   - allow_indexing=true (publicar para revisión del cliente).
 *
 * Uso:
 *   node --env-file=.env.local scripts/seed-baruj.mjs --dry-run
 *   node --env-file=.env.local scripts/seed-baruj.mjs --run
 *   node --env-file=.env.local scripts/seed-baruj.mjs --run --publish
 */
import { createClient }             from '@supabase/supabase-js';
import { readFileSync, existsSync } from 'fs';
import { join, dirname }            from 'path';
import { fileURLToPath }            from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DRY_RUN   = !process.argv.includes('--run');
const PUBLISH   = process.argv.includes('--publish');

const URL_SB  = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SVC_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL_SB || !SVC_KEY) {
  console.error('❌ Faltan NEXT_PUBLIC_SUPABASE_URL y/o SUPABASE_SERVICE_ROLE_KEY');
  process.exit(1);
}

const svc = createClient(URL_SB, SVC_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const SLUG    = 'baruj-hashen-yeshua';
const BATCH   = 'baruj-2026-12';
const PKG_DIR = join(__dirname, '..', 'catalogos', 'Baruj_Hashen_Yeshua');

const log  = m => process.stdout.write(m + '\n');
const ok   = m => log(`  ✅ ${m}`);
const warn = m => log(`  ⚠️  ${m}`);
const skip = m => log(`  ⏭  ${m}`);
const dry  = m => log(`  [DRY] ${m}`);
const step = m => log(`\n── ${m}`);
const err  = m => { log(`  ❌ ${m}`); };

log(DRY_RUN
  ? '\n╔══ DRY RUN ══════════════════════════════╗\n║ Sin cambios reales                      ║\n╚═════════════════════════════════════════╝\n'
  : '\n╔══ REAL ═════════════════════════════════╗\n║ Aplicando cambios en producción         ║\n╚═════════════════════════════════════════╝\n');

// ── Leer fuente ──────────────────────────────────────────────────────────────
step('Verificación de fuente');

const productos = JSON.parse(readFileSync(join(PKG_DIR, 'datos', 'productos.json'), 'utf-8'));
const categorias = JSON.parse(readFileSync(join(PKG_DIR, 'datos', 'categorias.json'), 'utf-8'));
const vendedores = JSON.parse(readFileSync(join(PKG_DIR, 'datos', 'vendedores.json'), 'utf-8'));
const config     = JSON.parse(readFileSync(join(PKG_DIR, 'datos', 'configuracion.json'), 'utf-8'));

// Verificación de integridad
const totalProductos = productos.length;
const refs = productos.map(p => p.referencia_importacion);
const uniqueRefs = new Set(refs);
if (totalProductos !== 285) {
  err(`Se esperaban 285 productos, encontrados ${totalProductos}. Abortando.`);
  process.exit(1);
}
if (uniqueRefs.size !== 285) {
  err(`Referencias no únicas: ${totalProductos} productos, ${uniqueRefs.size} refs únicas. Abortando.`);
  process.exit(1);
}
// Verificar las dos presentaciones de ARO2641
const aro2641 = productos.filter(p => p.codigo === 'ARO2641');
if (aro2641.length !== 2) {
  err(`ARO2641 debe tener 2 presentaciones, encontradas ${aro2641.length}. Abortando.`);
  process.exit(1);
}
const conFoto     = productos.filter(p => p.estado_imagen !== 'pendiente').length;
const sinFoto     = productos.filter(p => p.estado_imagen === 'pendiente').length;
const sinEuro     = productos.filter(p => p.precios.euro.centavos === null).length;
const totalCats   = new Set(productos.map(p => p.categoria)).size;

log(`  Productos:     ${totalProductos} (${uniqueRefs.size} refs únicas)`);
log(`  Categorías:    ${totalCats}`);
log(`  Con foto:      ${conFoto}  |  Pendiente: ${sinFoto}`);
log(`  Sin EUR:       ${sinEuro}`);
log(`  ARO2641:       ${aro2641.map(p => p.referencia_importacion).join(', ')}`);
log(`  Vendedores:    ${vendedores.length}`);
ok('Fuente verificada');

// ── 0. Verificar entorno ─────────────────────────────────────────────────────
step('0. Verificando entorno Supabase');

const { data: slugConflict } = await svc
  .from('restaurants')
  .select('id, name, slug, status')
  .eq('slug', SLUG)
  .is('deleted_at', null)
  .maybeSingle();

if (slugConflict) {
  const isBaruj = slugConflict.name.toLowerCase().includes('baruj') ||
                  slugConflict.name.toLowerCase().includes('hashen');
  if (!isBaruj) {
    err(`Slug "${SLUG}" ocupado por "${slugConflict.name}" (distinta identidad). Abortando.`);
    process.exit(1);
  }
  log(`  Slug ya existe: "${slugConflict.name}" (${slugConflict.id}) — reutilizando`);
} else {
  log(`  Slug "${SLUG}" disponible → se creará nuevo restaurante`);
}

// ── 1. Restaurante ───────────────────────────────────────────────────────────
step('1. Restaurante');
let restaurantId = slugConflict?.id ?? null;

if (!restaurantId) {
  if (DRY_RUN) {
    dry(`Crearía restaurante "${config.nombre}" [${SLUG}] status=active currency=USD`);
    restaurantId = 'dry-rid';
  } else {
    const { data: r, error } = await svc.from('restaurants').insert({
      name:     config.nombre,
      slug:     SLUG,
      currency: 'USD',
      timezone: 'America/Caracas',
      status:   'active',
    }).select('id').single();
    if (error) { err(`Restaurante: ${error.message}`); process.exit(1); }
    restaurantId = r.id;
    ok(`Restaurante creado: ${SLUG} (${restaurantId})`);
  }
} else {
  skip(`Restaurante existente: ${restaurantId}`);
}

// ── 2. Plan — buscar plan $50 con orders=true ────────────────────────────────
step('2. Plan de USD 50');

// El prompt indica: buscar plan con price_cents=5000, si no existe crearlo.
const { data: plansRaw } = await svc
  .from('plans')
  .select('id, plan_code, name, price_cents, max_products, orders_included, is_active')
  .eq('is_test', false)
  .order('price_cents');

const plans = plansRaw ?? [];
log(`  Planes disponibles:`);
plans.forEach(p => log(`    ${p.plan_code ?? '(sin code)'} | ${p.name} | $${(p.price_cents/100).toFixed(2)} | max=${p.max_products} | orders=${p.orders_included} | active=${p.is_active}`));

// Buscar plan activo con price_cents=5000 y orders_included=true
// Solo acepta coincidencia exacta a $50 con carrito. Si no existe, se crea uno.
let targetPlan = plans.find(p => p.price_cents === 5000 && p.orders_included === true && p.is_active);

if (targetPlan) {
  log(`  Plan seleccionado: "${targetPlan.name}" (${targetPlan.plan_code}) — $${(targetPlan.price_cents/100).toFixed(2)}, max=${targetPlan.max_products}`);
} else {
  // Crear plan baruj-full-50
  if (DRY_RUN) {
    dry(`Crearía plan "baruj-full-50" price_cents=5000 max_products=400 orders=true`);
    targetPlan = { id: 'dry-plan-id', plan_code: 'baruj-full-50', name: 'Baruj Full 50', price_cents: 5000, max_products: 400 };
  } else {
    const { data: np, error: npErr } = await svc.from('plans').insert({
      plan_code:          'baruj-full-50',
      name:               'Full 50',
      description:        'Plan full USD 50 — 400 productos, carrito, variantes.',
      price_cents:        5000,
      currency:           'USD',
      max_products:       400,
      max_members:        2,
      max_images_per_product: 5,
      orders_included:    true,
      variants_included:  true,
      custom_domain_included: false,
      plan_visible_publicly: false,
      periodicity_note:   'Periodicidad según acuerdo individual.',
      allowed_roles:      ['owner'],
      is_active:          true,
      is_test:            false,
    }).select('id, plan_code, name, price_cents, max_products').single();
    if (npErr) { err(`Plan: ${npErr.message}`); process.exit(1); }
    targetPlan = np;
    ok(`Plan creado: "${np.name}" (${np.plan_code}) — $${(np.price_cents/100).toFixed(2)}`);
  }
}

// ── 3. Suscripción ───────────────────────────────────────────────────────────
step('3. Suscripción al plan');

const { data: existingSub } = await svc
  .from('subscriptions')
  .select('id, status, ends_at')
  .eq('restaurant_id', restaurantId)
  .eq('status', 'active')
  .maybeSingle();

if (existingSub) {
  skip(`Suscripción activa existente: ${existingSub.id}`);
} else if (DRY_RUN) {
  dry(`Crearía suscripción al plan ${targetPlan.plan_code} para ${restaurantId}`);
} else {
  const { data: sub, error: subErr } = await svc.from('subscriptions').insert({
    restaurant_id: restaurantId,
    plan_id:       targetPlan.id,
    status:        'active',
    starts_at:     new Date().toISOString(),
    ends_at:       null,  // sin expiración automática
  }).select('id').single();
  if (subErr) { err(`Suscripción: ${subErr.message}`); process.exit(1); }
  ok(`Suscripción creada: ${sub.id}`);
}

// ── 4. Configuración de tienda ───────────────────────────────────────────────
step('4. Configuración de tienda');

const configData = {
  restaurant_id:         restaurantId,
  primary_color:         '#244D77',   // azul Baruj
  background_color:      '#F3F6FA',   // gris claro
  phone:                 null,        // no suministrado
  whatsapp:              null,        // multi-vendor → no whatsapp único
  instagram_url:         config.instagram ? `https://www.instagram.com/${config.instagram}/` : null,
  address:               config.direccion,
  orders_enabled:        true,
  checkout_mode:         'whatsapp_simple',
  sells_by_weight:       false,
  show_prices:           true,
  pickup_enabled:        false,
  delivery_enabled:      false,
  is_temporarily_closed: false,
  allow_indexing:        PUBLISH ? true : false,
  seo_title:             'BARUJ HASHEN YESHUA, C.A. | Catálogo de distribución',
  seo_description:       'Distribuidora de artículos para bicicletas y accesorios. Maracay, Edo. Aragua. Pedidos por WhatsApp.',
};

if (DRY_RUN) {
  dry(`Upsert restaurant_config: color=${configData.primary_color} bg=${configData.background_color}`);
} else {
  const { error } = await svc.from('restaurant_config').upsert(configData, { onConflict: 'restaurant_id' });
  if (error) warn(`Config: ${error.message}`);
  else ok('restaurant_config configurado');
}

// ── 5. Logo ──────────────────────────────────────────────────────────────────
step('5. Logo');

const logoLocalPath = join(PKG_DIR, 'marca', 'logo-1080.webp');
const logoStorePath = `${restaurantId}/baruj-logo-1080.webp`;

if (!existsSync(logoLocalPath)) {
  warn(`Logo no encontrado: ${logoLocalPath}`);
} else {
  const { data: currentCfg } = await svc.from('restaurant_config')
    .select('logo_path').eq('restaurant_id', restaurantId).maybeSingle();

  if (currentCfg?.logo_path === logoStorePath) {
    skip(`Logo ya subido: ${logoStorePath.split('/').pop()}`);
  } else if (DRY_RUN) {
    dry(`Subiría logo a restaurant-assets/${logoStorePath}`);
  } else {
    const buf = readFileSync(logoLocalPath);
    const { error: upErr } = await svc.storage
      .from('restaurant-assets')
      .upload(logoStorePath, buf, { contentType: 'image/webp', upsert: true });
    if (upErr) {
      warn(`Logo upload: ${upErr.message}`);
    } else {
      const { error: cfgErr } = await svc.from('restaurant_config')
        .update({ logo_path: logoStorePath })
        .eq('restaurant_id', restaurantId);
      if (cfgErr) warn(`Logo path: ${cfgErr.message}`);
      else ok(`Logo subido: ${logoStorePath}`);
    }
  }
}

// ── 6. Categorías ────────────────────────────────────────────────────────────
step('6. Categorías');

// Usar el orden del archivo categorias.json (campo "orden")
const catList = categorias.sort((a, b) => a.orden - b.orden).map(c => c.nombre);
const categoryMap = {};

for (let i = 0; i < catList.length; i++) {
  const name = catList[i];
  const { data: existing } = await svc.from('categories')
    .select('id')
    .eq('restaurant_id', restaurantId)
    .eq('name', name)
    .maybeSingle();

  if (existing) {
    categoryMap[name] = existing.id;
    skip(`Categoría ya existe: "${name}"`);
    continue;
  }

  if (DRY_RUN) {
    dry(`Crearía categoría "${name}" pos=${i}`);
    categoryMap[name] = `dry-cat-${i}`;
  } else {
    const { data: cat, error } = await svc.from('categories').insert({
      restaurant_id: restaurantId,
      name,
      position: i,
      is_active: true,
    }).select('id').single();
    if (error) { warn(`Categoría "${name}": ${error.message}`); continue; }
    categoryMap[name] = cat.id;
    ok(`Categoría creada: "${name}" (${cat.id})`);
  }
}

// ── 7. Productos e imágenes ──────────────────────────────────────────────────
step('7. Productos e imágenes (285) — batch paralelo de 8');

const imgStats = { uploaded: 0, skipped: 0, missing: 0 };
let creados = 0, omitidos = 0, advertencias = 0;

// Pre-cargar todos los import_refs existentes para evitar N+1 queries de idempotencia
const { data: existingRefs } = await svc.from('catalog_import_refs')
  .select('source_ref, product_id')
  .eq('restaurant_id', restaurantId)
  .eq('batch_key', BATCH);
const refMap = new Map((existingRefs ?? []).map(r => [r.source_ref, r.product_id]));
log(`  Refs ya importadas en esta batch: ${refMap.size}`);

// Pre-cargar product_images existentes para skip eficiente en re-importación
const { data: existingImgs } = await svc.from('product_images')
  .select('product_id, storage_path')
  .eq('restaurant_id', restaurantId);
const imgSet = new Set((existingImgs ?? []).map(i => `${i.product_id}:${i.storage_path}`));
log(`  Imágenes ya registradas: ${imgSet.size}`);

async function importarProducto(pos, p) {
  const catId = categoryMap[p.categoria];
  if (!catId) { warn(`Sin categoría para ${p.referencia_importacion}: "${p.categoria}"`); return 'warn'; }

  let productId = refMap.get(p.referencia_importacion) ?? null;

  if (productId) {
    // ya importado — solo omitir conteo de producto, pero aún verificar imagen
  } else {
    const basePrice  = p.precios.especial.centavos;
    const altPrice   = p.precios.euro.centavos;
    const isPublished = PUBLISH;

    if (DRY_RUN) {
      dry(`Crearía "${p.nombre}" (${p.referencia_importacion}) USD=${basePrice}¢ EUR=${altPrice ?? 'null'}¢`);
      productId = `dry-pid-${p.referencia_importacion}`;
      creados++;
    } else {
      const nombre = p.nombre.length > 148 ? p.nombre.substring(0, 148) + '…' : p.nombre;
      const { data: prod, error } = await svc.rpc('upsert_product_admin', {
        p_restaurant_id: restaurantId,
        p_product: {
          category_id:      catId,
          name:             nombre,
          description:      null,
          base_price_cents: basePrice,
          is_available:     true,
          is_published:     isPublished,
          position:         pos,
          image_fit:        'contain',
        },
        p_variants:      [],
        p_option_groups: [],
      });
      if (error) { warn(`${p.referencia_importacion}: ${error.message}`); return 'warn'; }
      productId = prod;

      // Actualizar columnas alt_price (migration 063)
      const updateData = {
        price_original:     p.precios.especial.valor_original,
        alt_price_original: p.precios.euro.valor_original,
        alt_price_currency: 'EUR',
      };
      if (altPrice !== null && altPrice !== undefined) {
        updateData.alt_price_cents = altPrice;
      }
      const [altRes, refRes] = await Promise.all([
        svc.from('products').update(updateData).eq('id', productId).eq('restaurant_id', restaurantId),
        svc.from('catalog_import_refs').insert({
          restaurant_id: restaurantId,
          product_id:    productId,
          source_ref:    p.referencia_importacion,
          batch_key:     BATCH,
        }),
      ]);
      if (altRes.error) warn(`${p.referencia_importacion} alt_price: ${altRes.error.message}`);
      if (refRes.error && !refRes.error.message.includes('duplicate')) {
        warn(`import_ref ${p.referencia_importacion}: ${refRes.error.message}`);
      }

      ok(`Producto: ${p.referencia_importacion} "${p.nombre.substring(0, 40)}" (${productId})`);
      creados++;
    }
  }

  // ── Imagen del producto ─────────────────────────────────────────────────
  const imgLocalFile = p.imagen_principal;
  if (!imgLocalFile) { imgStats.missing++; return 'ok'; }

  const imgLocalPath = join(PKG_DIR, imgLocalFile);
  const fileName     = imgLocalFile.split('/').pop();
  const storePath    = `${restaurantId}/${p.referencia_importacion.toLowerCase()}/${fileName}`;

  if (!existsSync(imgLocalPath)) {
    warn(`${p.referencia_importacion}: imagen no encontrada: ${imgLocalFile}`);
    imgStats.missing++;
    return 'ok';
  }

  // Usar el set pre-cargado para skip rápido
  const imgKey = `${productId}:${storePath}`;
  if (imgSet.has(imgKey)) { imgStats.skipped++; return 'ok'; }

  if (DRY_RUN) {
    imgStats.uploaded++;
    return 'ok';
  }

  // Subir imagen con upsert=true para evitar errores en re-importación
  const buf = readFileSync(imgLocalPath);
  const { error: upErr } = await svc.storage
    .from('product-images')
    .upload(storePath, buf, { contentType: 'image/webp', upsert: true });
  if (upErr) {
    warn(`${p.referencia_importacion} upload: ${upErr.message}`);
    imgStats.missing++;
    return 'ok';
  }

  const { error: imgRecErr } = await svc.from('product_images').insert({
    product_id:    productId,
    restaurant_id: restaurantId,
    storage_path:  storePath,
    alt_text:      p.nombre,
    position:      0,
  });
  if (imgRecErr && !imgRecErr.message.includes('duplicate')) {
    warn(`${p.referencia_importacion} img_record: ${imgRecErr.message}`);
  } else {
    imgStats.uploaded++;
  }
  return 'ok';
}

// Procesar en batches de 8 en paralelo
const BATCH_SIZE = 8;
for (let i = 0; i < productos.length; i += BATCH_SIZE) {
  const batch = productos.slice(i, i + BATCH_SIZE);
  const results = await Promise.all(batch.map((p, j) => importarProducto(i + j, p)));
  const warnings = results.filter(r => r === 'warn').length;
  const skips = results.filter(r => r === 'skip').length;
  advertencias += warnings;
  omitidos += skips;
  const pct = Math.round(((i + batch.length) / productos.length) * 100);
  if (!DRY_RUN) log(`  Progreso: ${Math.min(i + BATCH_SIZE, productos.length)}/${productos.length} (${pct}%)`);
}

// ── 8. Vendedores (restaurant_sellers) ─────────────────────────────────────
step('8. Vendedores de WhatsApp (4)');

for (let i = 0; i < vendedores.length; i++) {
  const v = vendedores[i];

  // Idempotencia: buscar por restaurant_id + whatsapp
  const { data: existingSeller } = await svc.from('restaurant_sellers')
    .select('id')
    .eq('restaurant_id', restaurantId)
    .eq('whatsapp', v.whatsapp)
    .maybeSingle();

  if (existingSeller) {
    skip(`Vendedor ya existe: ${v.nombre} (${v.whatsapp})`);
    continue;
  }

  if (DRY_RUN) {
    dry(`Crearía vendedor "${v.nombre}" (${v.whatsapp}) pos=${i}`);
  } else {
    const { error } = await svc.from('restaurant_sellers').insert({
      restaurant_id: restaurantId,
      name:          v.nombre,
      whatsapp:      v.whatsapp,
      is_active:     true,
      position:      i,
    });
    if (error) warn(`Vendedor "${v.nombre}": ${error.message}`);
    else ok(`Vendedor creado: ${v.nombre} (${v.whatsapp})`);
  }
}

// ── 9. Publicación (si --publish) ────────────────────────────────────────────
if (PUBLISH && !DRY_RUN) {
  step('9. Publicando productos y activando indexación');
  const { error: pubErr } = await svc.from('products')
    .update({ is_published: true })
    .eq('restaurant_id', restaurantId)
    .is('deleted_at', null);
  if (pubErr) warn(`Publicar productos: ${pubErr.message}`);
  else ok('Todos los productos publicados');

  const { error: idxErr } = await svc.from('restaurant_config')
    .update({ allow_indexing: true })
    .eq('restaurant_id', restaurantId);
  if (idxErr) warn(`allow_indexing: ${idxErr.message}`);
  else ok('allow_indexing=true');
} else if (PUBLISH && DRY_RUN) {
  step('9. Publicación');
  dry('Publicaría productos y activaría allow_indexing');
} else {
  step('9. Publicación');
  skip('No se pasó --publish — productos creados en borrador. Usar --run --publish para publicar.');
}

// ── 10. Conciliación post-importación ────────────────────────────────────────
step('10. Conciliación');
if (!DRY_RUN) {
  const { count: prodCount } = await svc.from('products')
    .select('id', { count: 'exact', head: true })
    .eq('restaurant_id', restaurantId)
    .is('deleted_at', null);
  const { count: catCount } = await svc.from('categories')
    .select('id', { count: 'exact', head: true })
    .eq('restaurant_id', restaurantId);
  const { count: sellerCount } = await svc.from('restaurant_sellers')
    .select('id', { count: 'exact', head: true })
    .eq('restaurant_id', restaurantId);
  const { count: refCount } = await svc.from('catalog_import_refs')
    .select('id', { count: 'exact', head: true })
    .eq('restaurant_id', restaurantId)
    .eq('batch_key', BATCH);
  const { count: imgCount } = await svc.from('product_images')
    .select('id', { count: 'exact', head: true })
    .eq('restaurant_id', restaurantId);

  log(`  Productos en DB:  ${prodCount}  (esperado ≥285)`);
  log(`  Categorías en DB: ${catCount}   (esperado ≥${catList.length})`);
  log(`  Vendedores en DB: ${sellerCount} (esperado 4)`);
  log(`  Refs en batch:    ${refCount}   (esperado 285)`);
  log(`  Imágenes en DB:   ${imgCount}   (esperado ≤285)`);
}

// ── Resumen ──────────────────────────────────────────────────────────────────
step('Resumen');
log(`  Restaurante:       ${SLUG} (${restaurantId})`);
log(`  Plan:              "${targetPlan.name}" (${targetPlan.plan_code}) — $${(targetPlan.price_cents/100).toFixed(2)}`);
log(`  Categorías:        ${catList.length} definidas`);
log(`  Productos:         ${creados} creados, ${omitidos} omitidos, ${advertencias} advertencias`);
log(`  Imágenes:          subidas=${imgStats.uploaded} omitidas=${imgStats.skipped} faltantes=${imgStats.missing}`);
log(`  Dos listas:        USD (base_price_cents) + EUR (alt_price_cents)`);
log(`  Sin EUR:           ${sinEuro} productos → alt_price_cents=null → "Consultar" en modo €`);
log(`  Vendedores:        ${vendedores.map(v => v.nombre).join(', ')}`);
log(`  Publicado:         ${PUBLISH ? 'Sí (--publish)' : 'No — borrador'}`);
log(`  Modo:              ${DRY_RUN ? 'DRY RUN — sin cambios reales' : 'REAL — cambios aplicados'}`);

if (DRY_RUN) {
  log('\nEjecuta con --run para aplicar los cambios reales.');
  log('Agrega --publish para publicar al mismo tiempo.');
  log('\n  node --env-file=.env.local scripts/seed-baruj.mjs --run --publish\n');
} else {
  log('\n✅ Importación completada.');
  if (!PUBLISH) {
    log('\nPara publicar la tienda:');
    log('  node --env-file=.env.local scripts/seed-baruj.mjs --run --publish\n');
  } else {
    const catalogUrl = `${URL_SB.replace('supabase.co', 'supabase.co').replace(/\/$/, '')}`;
    log(`\n✅ Tienda publicada: https://[dominio]/r/${SLUG}\n`);
  }
}
