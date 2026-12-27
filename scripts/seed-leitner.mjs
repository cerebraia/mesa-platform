/**
 * seed-leitner.mjs — Importa LEITNER Bienestar & Estética Integral como tienda en borrador.
 *
 * Idempotente por (restaurant_id, source_ref) en catalog_import_refs.
 * Segunda ejecución: 0 duplicados, todos omitidos.
 *
 * Reglas de negocio aplicadas:
 *   - 100 productos en borrador (is_published=false).
 *   - Precios null → base_price_cents=0 → UI muestra "Consultar precio".
 *   - Carrito desactivado (orders_enabled=false) hasta confirmar precios y plan.
 *   - Sin suscripción a plan: plan no confirmado por el cliente.
 *   - Sin delivery, dirección, horario ni métodos de pago: datos no informados.
 *   - Logo: marca/identidad-original.webp (no el QR de Instagram).
 *   - object-fit: contain en todas las imágenes (productos sobre fondo blanco).
 *   - OCR no publicado como descripción comercial.
 *   - Consulta al WhatsApp +584143260545 con nombre del producto.
 *   - allow_indexing=false mientras sea borrador.
 *
 * Uso:
 *   node --env-file=.env.local scripts/seed-leitner.mjs --dry-run
 *   node --env-file=.env.local scripts/seed-leitner.mjs --run
 */
import { createClient }              from '@supabase/supabase-js';
import { readFileSync, existsSync }  from 'fs';
import { join, dirname }             from 'path';
import { fileURLToPath }             from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DRY_RUN   = !process.argv.includes('--run');

const URL_SB  = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SVC_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL_SB || !SVC_KEY) {
  console.error('❌ Faltan NEXT_PUBLIC_SUPABASE_URL y/o SUPABASE_SERVICE_ROLE_KEY');
  process.exit(1);
}

const svc = createClient(URL_SB, SVC_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const SLUG    = 'leitner';
const BATCH   = 'leitner-2026-12';
const PKG_DIR = join(__dirname, '..', 'catalogos', 'Leitner_Proyecto_Limpio');

const log  = m => process.stdout.write(m + '\n');
const ok   = m => log(`  ✅ ${m}`);
const warn = m => log(`  ⚠️  ${m}`);
const skip = m => log(`  ⏭  ${m}`);
const dry  = m => log(`  [DRY] ${m}`);
const step = m => log(`\n── ${m}`);

log(DRY_RUN
  ? '\n╔══ DRY RUN ══════════════════════════════╗\n║ Sin cambios reales                      ║\n╚═════════════════════════════════════════╝\n'
  : '\n╔══ REAL ═════════════════════════════════╗\n║ Aplicando cambios en producción         ║\n╚═════════════════════════════════════════╝\n');

// ── Leer fuente ──────────────────────────────────────────────────────────────
const negocio   = JSON.parse(readFileSync(join(PKG_DIR, 'datos', 'negocio.json'), 'utf-8'));
const productos = JSON.parse(readFileSync(join(PKG_DIR, 'datos', 'productos.json'), 'utf-8'));
log(`Fuente: ${productos.length} productos · ${PKG_DIR}`);

const withImages = productos.filter(p => p.image).length;
log(`  Con foto: ${withImages}  Todos en borrador: ${productos.length}`);

// Verificación de integridad: exactamente 100 refs únicas
const refs = productos.map(p => p.ref);
const uniqueRefs = new Set(refs);
if (refs.length !== 100 || uniqueRefs.size !== 100) {
  log(`❌ Integridad: se esperaban 100 refs únicas, encontradas ${refs.length} (${uniqueRefs.size} únicas). Abortando.`);
  process.exit(1);
}
log(`  ✅ Integridad: 100 referencias únicas`);

// ── 0. Verificar entorno ─────────────────────────────────────────────────────
step('0. Verificando entorno');

const { data: slugConflict } = await svc
  .from('restaurants')
  .select('id, name, slug, status')
  .eq('slug', SLUG)
  .is('deleted_at', null)
  .maybeSingle();

if (slugConflict) {
  const isLeitner = slugConflict.name.toLowerCase().includes('leitner');
  if (!isLeitner) {
    log(`❌ Slug "${SLUG}" ocupado por "${slugConflict.name}" (distinta identidad). Abortando.`);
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
    dry(`Crearía restaurante "${negocio.name}" [${SLUG}] status=active currency=USD`);
    restaurantId = 'dry-rid';
  } else {
    const { data: r, error } = await svc.from('restaurants').insert({
      name:     negocio.name,
      slug:     SLUG,
      currency: 'USD',
      timezone: 'America/Caracas',
      status:   'active',
    }).select('id').single();
    if (error) { log(`❌ Error al crear restaurante: ${error.message}`); process.exit(1); }
    restaurantId = r.id;
    ok(`Restaurante creado: ${SLUG} (${restaurantId})`);
  }
} else {
  skip(`Restaurante existente: ${restaurantId}`);
}

// ── 2. Configuración de tienda ───────────────────────────────────────────────
step('2. Configuración de tienda');

const configData = {
  restaurant_id:         restaurantId,
  primary_color:         '#957344',   // dorado
  background_color:      '#FAF6ED',   // blanco cálido
  phone:                 negocio.whatsapp,
  whatsapp:              negocio.whatsapp,  // 584143260545
  instagram_url:         negocio.instagram,
  orders_enabled:        false,  // carrito desactivado hasta confirmar precios y plan
  checkout_mode:         'whatsapp_simple',
  sells_by_weight:       false,
  show_prices:           true,   // muestra "Consultar precio" en lugar de ocultar todo
  pickup_enabled:        false,  // ubicación no informada
  delivery_enabled:      false,  // delivery no informado
  is_temporarily_closed: false,
  font_family:           'PlayfairDisplay',  // elegante, coherente con wellness/estética
  seo_title:             'Leitner Bienestar & Estética Integral | Catálogo',
  seo_description:       'Productos de bienestar y estética. Consulta disponibilidad y precios por WhatsApp.',
  allow_indexing:        false,  // borrador — no indexar aún
};

if (DRY_RUN) {
  dry(`Upsert restaurant_config: color=${configData.primary_color} bg=${configData.background_color} font=PlayfairDisplay`);
} else {
  const { error } = await svc.from('restaurant_config').upsert(configData, { onConflict: 'restaurant_id' });
  if (error) warn(`Config: ${error.message}`);
  else ok('restaurant_config configurado');
}

// ── 3. Logo ──────────────────────────────────────────────────────────────────
step('3. Logo');

// Logo definitivo con fondo marfil (v3). No usar versiones anteriores ni el QR.
// logo.webp y logo-v2.png en Storage se conservan como respaldo interno.
const logoLocalPath = join(PKG_DIR, 'marca', 'logo-marfil-v3.png');
const logoStorePath = `${restaurantId}/logo-v3.png`;
if (!existsSync(logoLocalPath)) {
  warn(`Logo no encontrado: ${logoLocalPath}`);
} else {
  // Check if logo_path already points to this version
  const { data: currentCfg } = await svc.from('restaurant_config')
    .select('logo_path').eq('restaurant_id', restaurantId).maybeSingle();
  if (currentCfg?.logo_path === logoStorePath) {
    skip(`Logo ya apunta a ${logoStorePath.split('/').pop()}`);
  } else if (DRY_RUN) {
    dry(`Subiría logo a restaurant-assets/${logoStorePath}`);
  } else {
    const buf = readFileSync(logoLocalPath);
    const { error: upErr } = await svc.storage
      .from('restaurant-assets')
      .upload(logoStorePath, buf, { contentType: 'image/png', upsert: true });
    if (upErr) {
      warn(`Logo upload: ${upErr.message}`);
    } else {
      const { error: cfgErr } = await svc.from('restaurant_config')
        .update({ logo_path: logoStorePath })
        .eq('restaurant_id', restaurantId);
      if (cfgErr) warn(`Logo path en config: ${cfgErr.message}`);
      else ok(`Logo subido: ${logoStorePath}`);
    }
  }
}

// ── 4. Categorías ────────────────────────────────────────────────────────────
step('4. Categorías');

const categoryNames = [...new Set(productos.map(p => p.category))];
const categoryMap = {};  // name → id

for (let i = 0; i < categoryNames.length; i++) {
  const name = categoryNames[i];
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
    dry(`Crearía categoría "${name}" en posición ${i}`);
    categoryMap[name] = `dry-cat-${i}`;
  } else {
    const { data: cat, error } = await svc.from('categories').insert({
      restaurant_id: restaurantId,
      name,
      position: i,
    }).select('id').single();
    if (error) { warn(`Categoría "${name}": ${error.message}`); continue; }
    categoryMap[name] = cat.id;
    ok(`Categoría creada: "${name}" (${cat.id})`);
  }
}

// ── 5. Productos e imágenes ──────────────────────────────────────────────────
step('5. Productos e imágenes');

/*
 * Todos los productos:
 *   - is_published=false (borrador).
 *   - base_price_cents=0 → UI muestra "Consultar precio".
 *   - description=null (OCR no validado).
 *   - image_fit='contain' (producto sobre blanco, sin recorte).
 *   - buy_enabled=false en la fuente; orders_enabled=false en config.
 *
 * No se crean variantes: presentaciones pendientes de confirmar por cliente.
 */

const imgStats = { uploaded: 0, skipped: 0, missing: 0 };

for (let pos = 0; pos < productos.length; pos++) {
  const p = productos[pos];
  const catId = categoryMap[p.category];
  if (!catId) { warn(`Sin categoría para ${p.ref}: ${p.category}`); continue; }

  // Idempotencia via catalog_import_refs
  const { data: refRow } = await svc.from('catalog_import_refs')
    .select('product_id')
    .eq('restaurant_id', restaurantId)
    .eq('source_ref', p.ref)
    .maybeSingle();

  let productId = refRow?.product_id ?? null;

  if (productId) {
    skip(`${p.ref} "${p.name}" — ya importado (${productId})`);
  } else {
    if (DRY_RUN) {
      dry(`Crearía producto "${p.name}" (${p.ref}) cat=${catId} price=0 (Consultar)`);
      productId = `dry-pid-${p.ref}`;
    } else {
      const { data: prod, error } = await svc.rpc('upsert_product_admin', {
        p_restaurant_id: restaurantId,
        p_product: {
          category_id:      catId,
          name:             p.name,
          description:      null,          // OCR no validado; dejar vacío
          base_price_cents: 0,             // null en fuente → "Consultar precio" en UI
          is_available:     true,
          is_published:     false,         // borrador
          position:         pos,
          image_fit:        'contain',     // producto sobre blanco, sin recorte
        },
        p_variants:      [],
        p_option_groups: [],
      });
      if (error) { warn(`${p.ref}: ${error.message}`); continue; }
      productId = prod;
      ok(`Producto creado: ${p.ref} "${p.name}" (${productId})`);

      // Registrar en catalog_import_refs para idempotencia
      await svc.from('catalog_import_refs').insert({
        restaurant_id: restaurantId,
        product_id:    productId,
        source_ref:    p.ref,
        batch_key:     BATCH,
      }).then(({ error: refErr }) => {
        if (refErr && !refErr.message.includes('duplicate')) {
          warn(`import_ref ${p.ref}: ${refErr.message}`);
        }
      });
    }
  }

  // ── Imagen del producto ─────────────────────────────────────────────────
  if (!p.image) {
    warn(`${p.ref}: sin imagen en fuente`);
    imgStats.missing++;
    continue;
  }

  const imgPath    = join(PKG_DIR, p.image);
  const fileName   = p.image.split('/').pop();
  const storePath  = `${restaurantId}/${p.ref.toLowerCase()}/${fileName}`;

  if (!existsSync(imgPath)) {
    warn(`  ${p.ref} imagen no encontrada en disco: ${p.image}`);
    imgStats.missing++;
    continue;
  }

  // Verificar si ya existe el registro de imagen
  const { data: existingImg } = await svc.from('product_images')
    .select('id')
    .eq('product_id', productId)
    .eq('storage_path', storePath)
    .maybeSingle();

  if (existingImg) {
    imgStats.skipped++;
    continue;
  }

  if (DRY_RUN) {
    dry(`  ${p.ref}: subiría ${storePath}`);
    imgStats.uploaded++;
    continue;
  }

  const buf = readFileSync(imgPath);
  const { error: upErr } = await svc.storage
    .from('product-images')
    .upload(storePath, buf, { contentType: 'image/webp', upsert: false });

  if (upErr && !upErr.message.includes('already exists')) {
    warn(`  ${p.ref} upload: ${upErr.message}`);
    imgStats.missing++;
    continue;
  }

  const { error: imgRecErr } = await svc.from('product_images').insert({
    product_id:    productId,
    restaurant_id: restaurantId,
    storage_path:  storePath,
    alt_text:      p.name,
    position:      0,
  });
  if (imgRecErr && !imgRecErr.message.includes('duplicate')) {
    warn(`  ${p.ref} img_record: ${imgRecErr.message}`);
  } else if (!imgRecErr) {
    imgStats.uploaded++;
  }
}

// ── Resumen ──────────────────────────────────────────────────────────────────
step('Resumen');
log(`  Restaurante:  ${SLUG} (${restaurantId})`);
log(`  Categorías:   ${categoryNames.length}`);
log(`  Productos:    ${productos.length} borradores`);
log(`  Imágenes:     subidas=${imgStats.uploaded} omitidas=${imgStats.skipped} faltantes=${imgStats.missing}`);
log(`  Precios:      todos "Consultar precio" (base_price_cents=0)`);
log(`  Modo:         ${DRY_RUN ? 'DRY RUN — sin cambios reales' : 'REAL — cambios aplicados'}`);

if (DRY_RUN) {
  log('\nEjecuta con --run para aplicar los cambios reales.\n');
} else {
  log('\n✅ Importación completada.');
  log('\nPendientes antes de publicar:');
  log('  · Plan y suscripción: no activados — confirmar con el cliente.');
  log('  · Precios: todos en "Consultar precio" — confirmar con el cliente antes de publicar.');
  log('  · Carrito (orders_enabled): desactivado — activar tras confirmar precios y plan.');
  log('  · Delivery, dirección, horario, métodos de pago: no informados.');
  log('  · Verificar correspondencia imagen ↔ producto (AI-edited, revisar etiquetas).');
  log('  · Variantes de presentación: una segunda ejecución no genera duplicados.');
  log('  · Permitir indexación (allow_indexing) solo tras publicar con datos validados.\n');
}
