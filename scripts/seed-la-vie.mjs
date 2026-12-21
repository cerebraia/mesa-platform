/**
 * seed-la-vie.mjs — Importa La Vie como tienda en borrador.
 *
 * Idempotente por (restaurant_id, source_ref) en catalog_import_refs.
 * Segunda ejecución: 0 duplicados, todos omitidos.
 *
 * Reglas de negocio:
 *   - Textiles: venta por pieza o set según confirmación. NO aplica lógica de kg.
 *   - Delivery, dirección, horario y métodos de pago no informados: no se inventan.
 *   - Productos en borrador: buy_enabled=false en la fuente; orders_enabled=false en config.
 *   - Consulta al WhatsApp correcto (+584129236851), con nombre de producto y referencia.
 *   - Abrir WhatsApp ≠ pedido recibido.
 *   - No publicar '[completar material]' ni promesas térmicas sin confirmar.
 *   - Fotos de LAV-001 muestran Paz/Esperanza; no presentarlas como variante Fe.
 *   - LAV-002: cantidad del set no informada; no inventar número de piezas.
 *   - LAV-003: material pendiente; no incluir detalles de protección sin confirmar.
 *
 * Uso:
 *   node --env-file=.env.local scripts/seed-la-vie.mjs --dry-run
 *   node --env-file=.env.local scripts/seed-la-vie.mjs --run
 */
import { createClient } from '@supabase/supabase-js';
import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DRY_RUN   = !process.argv.includes('--run');

const URL_SB  = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SVC_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL_SB || !SVC_KEY) { console.error('Faltan NEXT_PUBLIC_SUPABASE_URL y/o SUPABASE_SERVICE_ROLE_KEY'); process.exit(1); }

const svc = createClient(URL_SB, SVC_KEY, { auth: { autoRefreshToken: false, persistSession: false } });

const SLUG    = 'la-vie';
const BATCH   = 'la-vie-2026-12';
const PKG_DIR = join(__dirname, '..', 'catalogos', 'La_Vie_Proyecto');

const log  = m => process.stdout.write(m + '\n');
const ok   = m => log(`  ✅ ${m}`);
const warn = m => log(`  ⚠️  ${m}`);
const skip = m => log(`  ⏭  ${m}`);
const dry  = m => log(`  [DRY] ${m}`);
const step = m => log(`\n── ${m}`);

log(DRY_RUN
  ? '\n╔══ DRY RUN ══════════════════════════════╗\n║ Sin cambios reales                      ║\n╚═════════════════════════════════════════╝\n'
  : '\n╔══ REAL ═════════════════════════════════╗\n║ Aplicando cambios en producción         ║\n╚═════════════════════════════════════════╝\n');

// ── Leer fuente ──────────────────────────────────────────────────
const negocio  = JSON.parse(readFileSync(join(PKG_DIR, 'datos', 'negocio.json'), 'utf-8'));
const productos = JSON.parse(readFileSync(join(PKG_DIR, 'datos', 'productos.json'), 'utf-8'));
log(`Fuente: ${productos.length} productos · ${PKG_DIR}`);

const withImages = productos.filter(p => p.images?.length > 0).length;
const totalImgs  = productos.reduce((s, p) => s + (p.images?.length ?? 0), 0);
log(`  Con foto: ${withImages}  Fotos total: ${totalImgs}  Todos en borrador: ${productos.length}`);

// ── 0. Verificar entorno ─────────────────────────────────────────
step('0. Verificando entorno');

const { data: slugConflict } = await svc.from('restaurants').select('id,name,slug,status')
  .eq('slug', SLUG).is('deleted_at', null).maybeSingle();

if (slugConflict) {
  const isLaVie = slugConflict.name.toLowerCase().includes('vie') ||
                  slugConflict.name.toLowerCase().includes('la vie');
  if (!isLaVie) {
    log(`❌ Slug "${SLUG}" ocupado por "${slugConflict.name}" (distinta identidad). Abortando.`);
    process.exit(1);
  }
  log(`  Slug ya existe: "${slugConflict.name}" (${slugConflict.id}) — reutilizando`);
} else {
  log(`  Slug "${SLUG}" disponible → se creará nuevo restaurante`);
}

const { data: plan } = await svc.from('plans').select('id, name, price_cents, max_products')
  .eq('plan_code', 'wac-emprendimiento').maybeSingle();
if (!plan) {
  log('❌ Plan wac-emprendimiento no encontrado. Aplica la migración 060 primero.');
  process.exit(1);
}
ok(`Plan: ${plan.name} $${plan.price_cents / 100}/periodo · ${plan.max_products} productos máx.`);

// ── 1. Restaurante ───────────────────────────────────────────────
step('1. Restaurante');
let restaurantId = slugConflict?.id ?? null;

if (!restaurantId) {
  if (DRY_RUN) {
    dry(`Crearía restaurante "${negocio.name}" [${SLUG}] status=active currency=USD`);
    restaurantId = 'dry-rid';
  } else {
    const { data: r, error } = await svc.from('restaurants').insert({
      name: negocio.name,
      slug: SLUG,
      currency: 'USD',
      timezone: 'America/Caracas',
      status: 'active',
    }).select('id').single();
    if (error) { log(`❌ Error al crear restaurante: ${error.message}`); process.exit(1); }
    restaurantId = r.id;
    ok(`Restaurante creado: ${SLUG} (${restaurantId})`);
  }
} else {
  skip(`Restaurante existente: ${restaurantId}`);
}

// ── 2. Configuración ─────────────────────────────────────────────
step('2. Configuración de tienda');

const configData = {
  restaurant_id:         restaurantId,
  description:           negocio.intro_proposed,
  primary_color:         negocio.brand.green,          // #197321
  background_color:      negocio.brand.background,     // #F7F5EF
  phone:                 negocio.whatsapp,
  whatsapp:              negocio.whatsapp,              // 584129236851
  instagram_url:         negocio.instagram,
  // TikTok no tiene campo propio; queda en pendientes
  orders_enabled:        false,  // Activar tras confirmar presentaciones y plan
  checkout_mode:         'whatsapp_simple',
  sells_by_weight:       false,  // Textiles: venta por pieza o set, NO por kg
  show_prices:           true,
  pickup_enabled:        false,  // Ubicación no informada
  delivery_enabled:      false,  // Delivery no informado
  is_temporarily_closed: false,
  font_family:           'PlayfairDisplay',
  seo_title:             'La Vie | Textiles artesanales para el hogar',
  seo_description:       'Textiles artesanales para vestir tus espacios con calidez, intención y calma. Detalles que hacen hogar.',
  allow_indexing:        false,  // Borrador — no indexar aún
};

if (DRY_RUN) {
  dry(`Upsert restaurant_config: color=${configData.primary_color} bg=${configData.background_color} font=PlayfairDisplay`);
} else {
  const { error } = await svc.from('restaurant_config').upsert(configData, { onConflict: 'restaurant_id' });
  if (error) warn(`Config: ${error.message}`);
  else ok('restaurant_config configurado');
}

// ── 3. Suscripción al plan Emprendimiento ────────────────────────
step('3. Suscripción al plan Emprendimiento');

const { data: existingSub } = await svc.from('subscriptions')
  .select('id, status')
  .eq('restaurant_id', restaurantId)
  .eq('status', 'active')
  .maybeSingle();

if (existingSub) {
  skip(`Suscripción activa ya existe (${existingSub.id})`);
} else if (DRY_RUN) {
  dry(`Crearía suscripción al plan ${plan.id} (Emprendimiento)`);
} else {
  const { error: subErr } = await svc.from('subscriptions').insert({
    restaurant_id: restaurantId,
    plan_id: plan.id,
    status: 'active',
    // Sin starts_at/ends_at: periodicidad pendiente de confirmar
    // Sin marcar como pagada: el pago se gestiona por separado
  });
  if (subErr) warn(`Suscripción: ${subErr.message}`);
  else ok('Suscripción al plan Emprendimiento creada');
}

// ── 4. Logo ──────────────────────────────────────────────────────
step('4. Logo');

const logoLocalPath = join(PKG_DIR, 'imagenes', 'logo-original.webp');
if (!existsSync(logoLocalPath)) {
  warn(`Logo no encontrado: ${logoLocalPath}`);
} else {
  const storePath = `${restaurantId}/logo.webp`;
  if (DRY_RUN) {
    dry(`Subiría logo a restaurant-assets/${storePath}`);
  } else {
    const buf = readFileSync(logoLocalPath);
    const { error: upErr } = await svc.storage.from('restaurant-assets')
      .upload(storePath, buf, { contentType: 'image/webp', upsert: true });
    if (upErr) warn(`Logo upload: ${upErr.message}`);
    else {
      const { error: cfgErr } = await svc.from('restaurant_config')
        .update({ logo_path: storePath })
        .eq('restaurant_id', restaurantId);
      if (cfgErr) warn(`Logo path en config: ${cfgErr.message}`);
      else ok(`Logo subido: ${storePath}`);
    }
  }
}

// ── 5. Categorías ────────────────────────────────────────────────
step('5. Categorías');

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

// ── 6. Productos e imágenes ──────────────────────────────────────
step('6. Productos e imágenes');

/*
 * Descripciones depuradas:
 *   LAV-001: Se omite referencia específica al bordado "Fe" porque las fotos
 *            muestran "Esperanza" y "Paz"; variante no confirmada.
 *   LAV-003: Se omite [completar material] y no se incluyen promesas de
 *            protección térmica sin confirmar.
 *   LAV-002: Precio $25 corresponde a "set"; piezas no informadas.
 *
 * Todos quedan is_published=false (borrador).
 * No se crean variantes: presentaciones pendientes de confirmar.
 */

const DESCRIPTIONS = {
  'LAV-001': 'Un pequeño detalle pensado para regalarle paz, calidez y significado a tus espacios. Confeccionado artesanalmente en liencillo natural, con bordes sutilmente deshilachados y caída de tiras en fibra natural.',
  'LAV-002': 'Inspirados en la calma de los elementos naturales, visten tu mesa con calidez y serenidad. Su tono arena neutro, su trama tejida y sus finos detalles bordados aportan armonía con un diseño sobrio y atemporal. Precio por set; cantidad de piezas por confirmar.',
  'LAV-003': 'Una pieza funcional de estética artesanal, diseñada para acompañar los momentos en tu cocina. Acabado textil y costuras decorativas. Material y presentación por confirmar.',
};

// Precio: se usa price_usd tal cual (USD); 0 para null.
// price_basis se muestra en descripción cuando aclara la unidad.
function priceCents(p) {
  return p.price_usd != null ? Math.round(p.price_usd * 100) : 0;
}

const imgStats = { uploaded: 0, skipped: 0, missing: 0 };

for (let pos = 0; pos < productos.length; pos++) {
  const p = productos[pos];
  const catId = categoryMap[p.category];
  if (!catId) { warn(`Sin categoría para ${p.ref}: ${p.category}`); continue; }

  // Check idempotency via catalog_import_refs
  const { data: refRow } = await svc.from('catalog_import_refs')
    .select('product_id')
    .eq('restaurant_id', restaurantId)
    .eq('source_ref', p.ref)
    .maybeSingle();

  let productId = refRow?.product_id ?? null;

  if (productId) {
    skip(`${p.ref} "${p.name}" — ya importado (${productId})`);
  } else {
    const description = DESCRIPTIONS[p.ref] ?? p.description ?? null;
    const cents = priceCents(p);

    if (DRY_RUN) {
      dry(`Crearía producto "${p.name}" (${p.ref}) cat=${catId} price=${cents}c`);
      productId = `dry-pid-${p.ref}`;
    } else {
      const { data: prod, error } = await svc.rpc('upsert_product_admin', {
        p_restaurant_id: restaurantId,
        p_product: {
          category_id:      catId,
          name:             p.name,
          description:      description,
          base_price_cents: cents,
          is_available:     true,
          is_published:     false,  // borrador
          position:         pos,
          image_fit:        'contain',
        },
        p_variants:      [],
        p_option_groups: [],
      });
      if (error) { warn(`${p.ref}: ${error.message}`); continue; }
      productId = prod;
      ok(`Producto creado: ${p.ref} "${p.name}" (${productId})`);

      // Registrar en catalog_import_refs
      await svc.from('catalog_import_refs').insert({
        restaurant_id: restaurantId,
        product_id:    productId,
        source_ref:    p.ref,
        batch_key:     BATCH,
      }).then(({ error: refErr }) => {
        if (refErr && !refErr.message.includes('duplicate')) warn(`import_ref ${p.ref}: ${refErr.message}`);
      });
    }
  }

  // ── Imágenes ─────────────────────────────────────────────────
  const images = p.images ?? [];
  for (let imgPos = 0; imgPos < images.length; imgPos++) {
    const imgRel  = images[imgPos];
    const imgPath = join(PKG_DIR, imgRel);

    if (!existsSync(imgPath)) {
      warn(`  ${p.ref} img ${imgPos}: archivo no encontrado (${imgRel})`);
      imgStats.missing++;
      continue;
    }

    const fileName  = imgRel.split('/').pop();
    const storePath = `${restaurantId}/${p.ref.toLowerCase()}/${fileName}`;

    // Check if image record already exists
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
      dry(`  ${p.ref} img ${imgPos}: subiría ${storePath}`);
      imgStats.uploaded++;
      continue;
    }

    const buf = readFileSync(imgPath);
    const { error: upErr } = await svc.storage.from('product-images')
      .upload(storePath, buf, { contentType: 'image/webp', upsert: false });

    if (upErr && !upErr.message.includes('already exists')) {
      warn(`  ${p.ref} img ${imgPos}: ${upErr.message}`);
      imgStats.missing++;
      continue;
    }

    const { error: imgRecErr } = await svc.from('product_images').insert({
      product_id:    productId,
      restaurant_id: restaurantId,
      storage_path:  storePath,
      alt_text:      p.name,
      position:      imgPos,
    });
    if (imgRecErr && !imgRecErr.message.includes('duplicate')) {
      warn(`  ${p.ref} img_record ${imgPos}: ${imgRecErr.message}`);
    } else if (!imgRecErr) {
      imgStats.uploaded++;
    }
  }
}

// ── Resumen ──────────────────────────────────────────────────────
step('Resumen');
log(`  Restaurante:  ${SLUG} (${restaurantId})`);
log(`  Productos:    ${productos.length} borradores`);
log(`  Imágenes:     subidas=${imgStats.uploaded} omitidas=${imgStats.skipped} no encontradas=${imgStats.missing}`);
log(`  Modo:         ${DRY_RUN ? 'DRY RUN — sin cambios reales' : 'REAL — cambios aplicados'}`);

if (DRY_RUN) {
  log('\nEjecuta con --run para aplicar los cambios reales.\n');
} else {
  log('\n✅ Importación completada.');
  log('Pendientes (no bloqueantes):');
  log('  · Delivery, ubicación, horario y métodos de pago — confirmar con La Vie antes de publicar.');
  log('  · LAV-001: confirmar variante Fe (fotos actuales muestran Paz/Esperanza).');
  log('  · LAV-002: confirmar cantidad de piezas del set.');
  log('  · LAV-003: confirmar material y presentación exacta.');
  log('  · TikTok @lavie_naturelle_ — no tiene campo propio; gestionar desde panel.');
  log('  · Activar orders_enabled y delivery_enabled tras confirmar todo lo anterior.\n');
}
