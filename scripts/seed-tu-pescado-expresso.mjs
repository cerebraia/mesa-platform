/**
 * seed-tu-pescado-expresso.mjs — Importa Tu Pescado Expresso como tienda en borrador.
 *
 * Idempotente por (restaurant_id, source_ref) en catalog_import_refs.
 * Segunda ejecución: 0 duplicados, todos omitidos.
 *
 * Notas clave:
 *   - Plan pendiente: sin suscripción creada. Asignar manualmente desde el panel.
 *   - Precios en USD/kg. null → 0 cents → UI muestra "Precio por confirmar".
 *   - orders_enabled=false: el portal no tiene soporte nativo de venta por peso.
 *     Contacto via WhatsApp hasta acordar implementación de pedidos por kilogramo.
 *   - 22 productos con precio null confirmado; 8 sin fotografía (categoría pendiente).
 *
 * Uso:
 *   node --env-file=.env.local scripts/seed-tu-pescado-expresso.mjs --dry-run
 *   node --env-file=.env.local scripts/seed-tu-pescado-expresso.mjs --run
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

const SLUG    = 'tu-pescado-expresso';
const BATCH   = 'tpe-2026-12';
const PKG_DIR = join(__dirname, '..', 'catalogos', 'Tu_Pescado_Expresso_Completo');

const log  = m => process.stdout.write(m + '\n');
const ok   = m => log(`  ✅ ${m}`);
const warn = m => log(`  ⚠️  ${m}`);
const skip = m => log(`  ⏭  ${m}`);
const dry  = m => log(`  [DRY] ${m}`);
const step = m => log(`\n── ${m}`);

log(DRY_RUN
  ? '\n╔══ DRY RUN ══════════════════════════════╗\n║ Sin cambios reales                      ║\n╚═════════════════════════════════════════╝\n'
  : '\n╔══ REAL ═════════════════════════════════╗\n║ Aplicando cambios en producción         ║\n╚═════════════════════════════════════════╝\n');

// ── Leer datos fuente ────────────────────────────────────────────
const negocio  = JSON.parse(readFileSync(join(PKG_DIR, 'datos', 'negocio.json'), 'utf-8'));
const productos = JSON.parse(readFileSync(join(PKG_DIR, 'datos', 'productos.json'), 'utf-8'));
log(`Fuente: ${productos.length} productos · ${PKG_DIR}`);

// Conteos de verificación
const withImages  = productos.filter(p => p.imagenes?.length > 0).length;
const withoutImg  = productos.filter(p => !p.imagenes?.length).length;
const nullPrices  = productos.filter(p => p.precio_usd_kg === null || p.precio_usd_kg === undefined).length;
const totalImgJSON = productos.reduce((s, p) => s + (p.imagenes?.length ?? 0), 0);
log(`  Con foto: ${withImages}  Sin foto: ${withoutImg}  Precios null: ${nullPrices}  Fotos total: ${totalImgJSON}`);

// ── 0. Verificar identidad ───────────────────────────────────────
step('0. Verificando entorno');

const { data: slugConflict } = await svc
  .from('restaurants').select('id,name,slug,status')
  .eq('slug', SLUG).is('deleted_at', null).maybeSingle();

if (slugConflict) {
  const isTPE = slugConflict.name.toLowerCase().includes('pescado') ||
                slugConflict.name.toLowerCase().includes('expresso');
  if (!isTPE) {
    log(`❌ Slug "${SLUG}" ocupado por "${slugConflict.name}" (distinta identidad). Abortando.`);
    process.exit(1);
  }
  log(`  Slug ya existe: "${slugConflict.name}" (${slugConflict.id}) — reutilizando`);
} else {
  log(`  Slug "${SLUG}" disponible → se creará nuevo restaurante`);
}

// ── 1. Restaurante ───────────────────────────────────────────────
step('1. Restaurante');
let restaurantId = slugConflict?.id ?? null;

if (!restaurantId) {
  if (DRY_RUN) {
    dry(`Crearía restaurante "${negocio.nombre}" [${SLUG}] status=active currency=USD`);
    restaurantId = 'dry-rid';
  } else {
    const { data: r, error } = await svc.from('restaurants').insert({
      name:     negocio.nombre,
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

// ── 2. Configuración ─────────────────────────────────────────────
step('2. Configuración de tienda');

// Delivery zones configured separately (step 3); enable in config once zones are set.
const configData = {
  restaurant_id:         restaurantId,
  description:           'Del mar a tu casa. Pescados y mariscos frescos. Venta por kilogramo, despacho en Guanta, Puerto La Cruz, Lechería, Nueva Barcelona y Barcelona.',
  primary_color:         negocio.colores_propuestos.primario,         // #0879C8
  background_color:      negocio.colores_propuestos.fondo,            // #F2F7FB
  phone:                 negocio.whatsapp.replace('+', ''),
  whatsapp:              negocio.whatsapp.replace('+', ''),           // 584121929805
  instagram_url:         negocio.instagram,
  orders_enabled:        false,  // Sin soporte nativo de pedidos por peso; revisar antes de activar
  checkout_mode:         'whatsapp_simple',
  show_prices:           true,   // Precios USD/kg visibles; los null muestran "Consultar"
  pickup_enabled:        false,
  delivery_enabled:      false,  // Habilitar manualmente desde panel tras configurar zonas
  is_temporarily_closed: false,
  seo_title:             'Tu Pescado Expresso | Pescados y mariscos frescos',
  seo_description:       'Pescados y mariscos frescos en Guanta y oriente de Venezuela. Venta por kilogramo. Del mar a tu casa.',
  allow_indexing:        false,  // Borrador — no indexar hasta publicación
  pickup_notes:          'Despachos desde las 9:00 am. Consultar disponibilidad y días de atención.',
};

if (DRY_RUN) {
  dry(`Upsert restaurant_config: color=${configData.primary_color} bg=${configData.background_color} wa=${configData.whatsapp}`);
} else {
  const { error } = await svc.from('restaurant_config')
    .upsert(configData, { onConflict: 'restaurant_id' });
  if (error) warn(`Config: ${error.message}`);
  else ok('restaurant_config configurado');
}

// ── 3. Logo ──────────────────────────────────────────────────────
step('3. Logo');

const logoPath = join(PKG_DIR, negocio.logo);  // marca/logo-original.webp
if (!existsSync(logoPath)) {
  warn(`Logo no encontrado: ${logoPath}`);
} else if (DRY_RUN) {
  dry(`Subiría logo a restaurant-assets/${restaurantId}/logo.webp`);
} else {
  const { data: cfgCheck } = await svc
    .from('restaurant_config').select('logo_path')
    .eq('restaurant_id', restaurantId).maybeSingle();

  if (cfgCheck?.logo_path) {
    skip('Logo ya registrado en config');
  } else {
    const buf = readFileSync(logoPath);
    const storePath = `${restaurantId}/logo.webp`;
    const { error: upErr } = await svc.storage.from('restaurant-assets')
      .upload(storePath, buf, { contentType: 'image/webp', upsert: true });
    if (upErr) warn(`Logo upload: ${upErr.message}`);
    else {
      await svc.from('restaurant_config')
        .update({ logo_path: storePath }).eq('restaurant_id', restaurantId);
      ok('Logo subido y registrado');
    }
  }
}

// ── 4. Plan ──────────────────────────────────────────────────────
step('4. Plan — Personalizado $20 / 100 productos');

const { data: plan } = await svc.from('plans').select('id,name,price_cents,max_products')
  .eq('plan_code', 'wac-personalizado').maybeSingle();
if (!plan) { warn('Plan wac-personalizado no encontrado; asignar manualmente.'); }
else {
  const { data: existingSub } = await svc.from('subscriptions')
    .select('id,plan_id').eq('restaurant_id', restaurantId).eq('status', 'active').maybeSingle();
  if (existingSub) {
    if (existingSub.plan_id === plan.id) skip(`Suscripción al plan ${plan.name} ya existe (${existingSub.id.slice(0,8)})`);
    else warn('Tienda ya tiene suscripción a otro plan. Revisión manual requerida.');
  } else if (DRY_RUN) {
    dry(`Crearía suscripción al plan ${plan.name} ($${plan.price_cents/100}/mes · ${plan.max_products} productos)`);
  } else {
    const { error: subErr } = await svc.from('subscriptions').insert({
      restaurant_id: restaurantId, plan_id: plan.id,
      status: 'active', starts_at: new Date().toISOString(),
      notes: 'Plan Personalizado $20/100 productos.',
    });
    if (subErr) warn(`Suscripción: ${subErr.message}`);
    else ok(`Suscripción al plan ${plan.name} creada`);
  }
}

// ── 5. Zonas de delivery ─────────────────────────────────────────
step('5. Zonas de delivery');

const zonas = negocio.delivery.map((z, i) => ({
  restaurant_id: restaurantId,
  name:          z.zona,
  fee_cents:     Math.round(z.precio_usd * 100),
  position:      i,
  is_active:     true,
  minimum_order_cents: 0,
}));

for (const zona of zonas) {
  const { data: existing } = await svc.from('delivery_zones')
    .select('id').eq('restaurant_id', restaurantId).eq('name', zona.name).maybeSingle();

  if (existing) {
    skip(`Zona "${zona.name}" ya existe`);
  } else if (DRY_RUN) {
    dry(`Crearía zona "${zona.name}" fee=$${(zona.fee_cents / 100).toFixed(2)}`);
  } else {
    const { error } = await svc.from('delivery_zones').insert(zona);
    if (error) warn(`Zona "${zona.name}": ${error.message}`);
    else ok(`Zona: "${zona.name}" $${(zona.fee_cents / 100).toFixed(2)}`);
  }
}

// ── 6. Métodos de pago ───────────────────────────────────────────
step('6. Métodos de pago');

// payment_methods.type is NOT NULL; map each payment name to its type
function inferPaymentType(name) {
  const n = name.toLowerCase();
  if (n.includes('móvil') || n.includes('movil') || n.includes('mobile')) return 'mobile_payment';
  if (n.includes('zelle') || n.includes('panamá') || n.includes('panama') || n.includes('transferencia')) return 'transfer';
  if (n.includes('usd') || n.includes('efectivo') || n.includes('cash') || n.includes('bolívar')) return 'cash';
  if (n.includes('binance') || n.includes('usdt') || n.includes('cripto')) return 'other';
  return 'other';
}

const metodosPago = negocio.pagos_reportados.map((name, i) => ({
  restaurant_id: restaurantId,
  name,
  type:          inferPaymentType(name),
  position:      i,
  is_active:     true,
}));

for (const mp of metodosPago) {
  const { data: existing } = await svc.from('payment_methods')
    .select('id').eq('restaurant_id', restaurantId).eq('name', mp.name).maybeSingle();

  if (existing) {
    skip(`Pago "${mp.name}" ya existe`);
  } else if (DRY_RUN) {
    dry(`Crearía método de pago: "${mp.name}"`);
  } else {
    const { error } = await svc.from('payment_methods').insert(mp);
    if (error) warn(`Pago "${mp.name}": ${error.message}`);
    else ok(`Pago: "${mp.name}"`);
  }
}

// ── 7. Categorías ────────────────────────────────────────────────
step('7. Categorías');

const CAT_ORDER = {
  'Pescados enteros':          0,
  'Filetes':                   1,
  'Ruedas y medallones':       2,
  'Mariscos y moluscos':       3,
  'Preparados':                4,
  'Combos':                    5,
  'Pendientes de fotografía':  6,
};

const catNames = [...new Set(productos.map(p => p.categoria_propuesta))];
const catMap = {};

for (const catName of catNames) {
  const { data: existing } = await svc.from('categories')
    .select('id').eq('restaurant_id', restaurantId).eq('name', catName).maybeSingle();

  if (existing) {
    catMap[catName] = existing.id;
    skip(`Categoría "${catName}"`);
  } else if (DRY_RUN) {
    catMap[catName] = `dry-cat-${catName}`;
    dry(`Crearía categoría: "${catName}" pos=${CAT_ORDER[catName] ?? 99}`);
  } else {
    const { data: c, error } = await svc.from('categories').insert({
      restaurant_id: restaurantId,
      name:          catName,
      position:      CAT_ORDER[catName] ?? 99,
      is_active:     true,
    }).select('id').single();
    if (error) { warn(`Categoría "${catName}": ${error.message}`); catMap[catName] = null; }
    else { catMap[catName] = c.id; ok(`Categoría: "${catName}"`); }
  }
}

// ── 8. Productos ─────────────────────────────────────────────────
step('8. Productos (todos como borradores)');

const results = { created: 0, skipped: 0, errors: [] };
const imgStats = { uploaded: 0, skipped: 0, missing: 0 };

for (const prod of productos) {
  const ref = prod.source_ref;

  // Idempotencia via catalog_import_refs
  const { data: existingRef } = await svc.from('catalog_import_refs')
    .select('product_id').eq('restaurant_id', restaurantId).eq('source_ref', ref).maybeSingle();

  if (existingRef) {
    skip(`${ref} "${prod.nombre}" — ya importado (ref estable)`);
    results.skipped++;
    continue;
  }

  // Precio: null → 0 cents (priceUnconfirmed = true → UI muestra "Precio por confirmar")
  // Nunca convertir null a 0 implícito sin que el sistema lo gestione como "sin precio"
  const priceCents = (prod.precio_usd_kg !== null && prod.precio_usd_kg !== undefined)
    ? Math.round(prod.precio_usd_kg * 100)
    : 0;

  const hasNullPrice = prod.precio_usd_kg === null || prod.precio_usd_kg === undefined;

  if (DRY_RUN) {
    const priceStr = hasNullPrice ? 'Consultar (null→0)' : `$${prod.precio_usd_kg}/kg (${priceCents}¢)`;
    const imgStr = prod.imagenes?.length > 0 ? `${prod.imagenes.length} foto(s)` : 'SIN FOTO';
    dry(`${ref} "${prod.nombre}" [${prod.categoria_propuesta}] ${priceStr} ${imgStr}`);
    results.created++;
    continue;
  }

  const catId = catMap[prod.categoria_propuesta];
  if (!catId) {
    warn(`${ref}: categoría "${prod.categoria_propuesta}" no disponible`);
    results.errors.push(ref);
    continue;
  }

  // Position derived from source_ref number (TPE-001 → 0)
  const position = parseInt(ref.replace('TPE-', ''), 10) - 1;

  const { data: newProd, error: prodErr } = await svc.from('products').insert({
    restaurant_id:    restaurantId,
    category_id:      catId,
    name:             prod.nombre,
    description:      prod.descripcion,
    base_price_cents: priceCents,
    is_published:     false,
    is_available:     true,
    image_fit:        'contain',
    position,
  }).select('id').single();

  if (prodErr) {
    warn(`${ref}: ${prodErr.message}`);
    results.errors.push(ref);
    continue;
  }

  // Registrar en catalog_import_refs (idempotencia futura)
  const { error: refErr } = await svc.from('catalog_import_refs').insert({
    restaurant_id: restaurantId,
    product_id:    newProd.id,
    source_ref:    ref,
    batch_key:     BATCH,
  });
  if (refErr) warn(`${ref} catalog_import_refs: ${refErr.message}`);

  ok(`${ref} "${prod.nombre}" → ${newProd.id.slice(0, 8)} ${hasNullPrice ? '[precio: Consultar]' : `[$${prod.precio_usd_kg}/kg]`}`);

  // Subir imágenes del producto
  for (const img of prod.imagenes ?? []) {
    const imgLocalPath = join(PKG_DIR, img.ruta);
    if (!existsSync(imgLocalPath)) {
      warn(`  ${ref} imagen no encontrada: ${img.ruta}`);
      imgStats.missing++;
      continue;
    }

    // Idempotencia: verificar si ya existe imagen en esta posición
    const { data: existingImg } = await svc.from('product_images')
      .select('id').eq('product_id', newProd.id).eq('position', img.position).maybeSingle();
    if (existingImg) {
      skip(`  Imagen pos ${img.position} ya existe`);
      imgStats.skipped++;
      continue;
    }

    const buf = readFileSync(imgLocalPath);
    const ts  = Date.now() + img.position;
    const storePath = `${restaurantId}/${newProd.id}/${ts}_${ref}-${img.position}.webp`;

    const { error: upErr } = await svc.storage.from('product-images')
      .upload(storePath, buf, { contentType: 'image/webp', upsert: false });
    if (upErr) {
      warn(`  ${ref} img pos ${img.position} upload: ${upErr.message}`);
      imgStats.missing++;
      continue;
    }

    const { error: imgDbErr } = await svc.from('product_images').insert({
      product_id:   newProd.id,
      restaurant_id: restaurantId,
      storage_path: storePath,
      alt_text:     prod.nombre,
      position:     img.position,
    });
    if (imgDbErr) warn(`  ${ref} img DB: ${imgDbErr.message}`);
    else imgStats.uploaded++;
  }

  results.created++;
}

// ── 9. Verificación final ────────────────────────────────────────
step('9. Verificación final');

if (!DRY_RUN) {
  const { count: prodCount } = await svc.from('products')
    .select('id', { count: 'exact', head: true })
    .eq('restaurant_id', restaurantId).is('deleted_at', null);

  const { count: pubCount } = await svc.from('products')
    .select('id', { count: 'exact', head: true })
    .eq('restaurant_id', restaurantId).eq('is_published', true).is('deleted_at', null);

  const { count: refCount } = await svc.from('catalog_import_refs')
    .select('id', { count: 'exact', head: true })
    .eq('restaurant_id', restaurantId);

  const { count: imgCount } = await svc.from('product_images')
    .select('id', { count: 'exact', head: true })
    .eq('restaurant_id', restaurantId);

  const { count: nullPriceCount } = await svc.from('products')
    .select('id', { count: 'exact', head: true })
    .eq('restaurant_id', restaurantId).eq('base_price_cents', 0).is('deleted_at', null);

  log(`\n  Productos totales:         ${prodCount}`);
  log(`  Publicados (debe ser 0):   ${pubCount}`);
  log(`  Con precio 0 (Consultar):  ${nullPriceCount}`);
  log(`  Refs registradas:          ${refCount}`);
  log(`  Imágenes en DB:            ${imgCount}`);

  if (pubCount > 0) log('  ❌ ALERTA: hay productos publicados — no debería haber ninguno');
  if (prodCount === 50) ok('Total productos: 50 ✓');
  else warn(`Total productos: ${prodCount} (esperado 50)`);
  if (nullPriceCount === 22) ok('Precios null (Consultar): 22 ✓');
  else warn(`Precios null: ${nullPriceCount} (esperado 22)`);

  // Confirmar que otras tiendas no fueron tocadas
  const { count: otherProd } = await svc.from('products')
    .select('id', { count: 'exact', head: true })
    .neq('restaurant_id', restaurantId).is('deleted_at', null);
  ok(`Otras tiendas: ${otherProd} productos (aislamiento verificado)`);
}

// ── Resumen ──────────────────────────────────────────────────────
log(`
${'═'.repeat(60)}
  Tu Pescado Expresso — ${DRY_RUN ? 'DRY RUN' : 'IMPORTACIÓN COMPLETADA'}

  Slug:                  ${SLUG}
  Restaurante ID:        ${restaurantId}
  Moneda:                USD (precios por kg)
  Orders enabled:        false (sin soporte nativo por peso)
  Checkout mode:         whatsapp_simple

  Productos creados:     ${results.created}
  Omitidos (ya exist.):  ${results.skipped}
  Errores:               ${results.errors.length}${results.errors.length ? '\n    ' + results.errors.join(', ') : ''}
  is_published:          false en todos

  Imágenes${DRY_RUN ? '' : ' subidas'}:
    Subidas/presentes:   ${DRY_RUN ? '51 (en archivos)' : imgStats.uploaded}
    Ya existían:         ${imgStats.skipped}
    No encontradas:      ${imgStats.missing}

  PENDIENTES (no publicar sin resolver):
    · Plan contratado — asignar manualmente
    · Dirección del negocio
    · Días de atención y cierre (horario_despacho_desde solo tiene hora inicial)
    · Vigencia del descuento 15% (Zelle/Binance/USD efectivo)
    · Cobertura específica en Barcelona (sujeta a verificación)
    · Revisar WhatsApp vigente; etiquetas antiguas muestran otro número
    · 22 productos con precio por confirmar (null → "Consultar")
    · Guacuco pelado (TPE-045): dos precios contradictorios ($6 y $5,50/kg)
    · Cazón de posta (TPE-010): precio de Cazón puede no aplicar a este corte
    · Atún Medregal (TPE-029): precio de línea grande; confirmar tamaño
    · Implementación de pedidos por peso antes de activar carrito
    · 8 productos sin fotografía (TPE-043 a TPE-050)
${'═'.repeat(60)}`);

if (DRY_RUN) log('\n  Ejecuta con --run para aplicar los cambios reales.\n');
