/**
 * setup-alinos-carmela-v2.mjs — Actualiza Aliños Carmela:
 *
 *  1. Actualiza descripción del negocio.
 *  2. Habilita el carrito (orders_enabled=true) como excepción por tienda;
 *     no modifica el plan Personalizado ni otras suscripciones.
 *  3. Añade variante de presentación a todos los productos con peso confirmado.
 *  4. Crea/actualiza Sal Dorada (CAR-041), Ajo mix en pasta (CAR-044)
 *     y Pasta de ajo Carmela (CAR-045) con sus fotos originales.
 *
 * Idempotente — repetirla no duplica productos ni imágenes.
 *
 * Uso:
 *   node --env-file=.env.local scripts/setup-alinos-carmela-v2.mjs --dry-run
 *   node --env-file=.env.local scripts/setup-alinos-carmela-v2.mjs --run
 */
import { createClient } from '@supabase/supabase-js';
import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DRY_RUN   = !process.argv.includes('--run');

const URL_SB  = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SVC_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL_SB || !SVC_KEY) { console.error('Faltan vars de entorno'); process.exit(1); }

const svc = createClient(URL_SB, SVC_KEY, { auth: { autoRefreshToken: false, persistSession: false } });

const RID   = 'c2b8a500-1a4d-4c12-8387-97d2b1929738';
const BATCH = 'carmela-v2-2026-12';
const CAT_ESPECIAS = 'b293f889-bdc0-4136-8b69-6b9e0ae555c1';

const PKG_DIR     = join(__dirname, '..', 'catalogos', 'Alinos_Carmela_Completo');
const DOWNLOADS   = join('/Users/fernandao2307/Downloads');

const log  = m => process.stdout.write(m + '\n');
const ok   = m => log(`  ✅ ${m}`);
const warn = m => log(`  ⚠️  ${m}`);
const skip = m => log(`  ⏭  ${m}`);
const dry  = m => log(`  [DRY] ${m}`);
const step = m => log(`\n── ${m}`);

log(DRY_RUN
  ? '\n╔══ DRY RUN ══════════════════════════════╗\n║ Sin cambios reales                      ║\n╚═════════════════════════════════════════╝\n'
  : '\n╔══ REAL ═════════════════════════════════╗\n║ Aplicando cambios en producción         ║\n╚═════════════════════════════════════════╝\n');

// ── Verificar restaurante ────────────────────────────────────────
step('0. Verificando restaurante');
const { data: rest } = await svc.from('restaurants').select('id, name, slug, status').eq('id', RID).single();
if (!rest) { log('❌ Restaurante no encontrado'); process.exit(1); }
log(`  "${rest.name}" (${rest.slug}) — ${rest.status}`);

// ── 1. Descripción y carrito ─────────────────────────────────────
step('1. Configuración — descripción y carrito');

const NEW_DESCRIPTION = 'En Falcón elaboramos nuestra línea de condimentos, especias, aliños preparados, ajo en pasta, salsas para pastas, sopas e infusiones naturales, sin aditivos. Nuestros productos se presentan en envases transparentes y sellados para ofrecerte frescura y confianza.';

if (DRY_RUN) {
  dry('UPDATE restaurant_config SET description=..., orders_enabled=true');
  dry(`  WhatsApp verificado: ${(await svc.from('restaurant_config').select('whatsapp').eq('restaurant_id', RID).single()).data?.whatsapp}`);
} else {
  const { data: cfg, error: cfgErr } = await svc.from('restaurant_config')
    .update({ description: NEW_DESCRIPTION, orders_enabled: true })
    .eq('restaurant_id', RID)
    .select('whatsapp, orders_enabled, checkout_mode, sells_by_weight')
    .single();
  if (cfgErr) { log(`❌ ${cfgErr.message}`); process.exit(1); }
  ok(`Descripción actualizada. orders_enabled=${cfg.orders_enabled}`);
  log(`  WhatsApp: ${cfg.whatsapp} | checkout: ${cfg.checkout_mode} | sells_by_weight: ${cfg.sells_by_weight}`);
}

// ── 2. Variantes de presentación en productos existentes ─────────
step('2. Variantes de presentación (peso confirmado)');

// Datos de peso del JSON de importación
const PESO_POR_REF = {
  'CAR-001': 10,  'CAR-002': 30,  // CAR-003: null (no confirmado)
  'CAR-004': 30,  'CAR-005': 10,  'CAR-006': 30,  'CAR-007': 20,
  'CAR-008': 30,  'CAR-009': 25,  'CAR-010': 15,  'CAR-011': 15,
  'CAR-012': 30,  'CAR-013': 30,  'CAR-014': 10,  'CAR-015': 30,
  'CAR-016': 60,  // CAR-017: null (no confirmado)
  'CAR-018': 15,  'CAR-019': 35,  'CAR-020': 30,  'CAR-021': 45,
  'CAR-022': 10,  'CAR-023': 15,  'CAR-024': 15,  'CAR-025': 30,
  'CAR-026': 50,  'CAR-027': 60,  'CAR-028': 10,  'CAR-029': 10,
  'CAR-030': 30,  'CAR-031': 5,   'CAR-032': 15,  'CAR-033': 120,
  'CAR-034': 120, 'CAR-035': 120, 'CAR-036': 200,
};

// Obtener todos los productos existentes con sus refs
const { data: importRefs } = await svc.from('catalog_import_refs')
  .select('source_ref, product_id')
  .eq('restaurant_id', RID);

let variantsAdded = 0;
let variantsSkipped = 0;
let variantsPending = 0;

for (const { source_ref, product_id } of importRefs ?? []) {
  const pesoG = PESO_POR_REF[source_ref];
  if (!pesoG) { variantsPending++; continue; } // sin peso confirmado

  // Verificar que el producto existe
  const { data: prod } = await svc.from('products')
    .select('name, base_price_cents')
    .eq('id', product_id)
    .maybeSingle();
  if (!prod) { warn(`${source_ref}: producto no encontrado`); continue; }

  // Verificar si ya tiene variante de presentación
  const variantName = `${pesoG} g`;
  const { data: existing } = await svc.from('product_variants')
    .select('id')
    .eq('product_id', product_id)
    .eq('name', variantName)
    .maybeSingle();

  if (existing) {
    variantsSkipped++;
    continue;
  }

  if (DRY_RUN) {
    dry(`${source_ref} "${prod.name}": añadiría variante "${variantName}" a $${prod.base_price_cents / 100}`);
    variantsAdded++;
    continue;
  }

  const { error: vErr } = await svc.from('product_variants').insert({
    product_id,
    restaurant_id: RID,
    name: variantName,
    price_cents: prod.base_price_cents,
    is_available: true,
    position: 0,
  });
  if (vErr) {
    warn(`${source_ref}: variante — ${vErr.message}`);
  } else {
    variantsAdded++;
  }
}

log(`  Variantes añadidas: ${variantsAdded}  omitidas (ya existen): ${variantsSkipped}  sin peso confirmado: ${variantsPending}`);

// ── 3. Tres nuevos productos ─────────────────────────────────────
step('3. Tres productos nuevos/actualizados');

// Definición de cada producto
const NEW_PRODUCTS = [
  {
    source_ref: 'CAR-041',
    name: 'Sal Dorada',
    peso_g: 500,
    base_price_cents: 85,
    codigo: '750606591648',
    descripcion: 'Sal Dorada. Presentación de 500 g.',
    img_local: join(DOWNLOADS, 'WhatsApp Image 2026-12-18 at 3.06.57 PM.jpeg'),
    img_storage: `${RID}/car-041/sal-dorada-01.jpeg`,
    img_content_type: 'image/jpeg',
    category_id: CAT_ESPECIAS,
    is_published: false,  // borrador
  },
  {
    source_ref: 'CAR-044',
    name: 'Ajo mix en pasta',
    peso_g: 50,
    base_price_cents: 66,
    codigo: '750606591672',
    descripcion: 'Ajo mix en pasta. Presentación de 50 g.',
    img_local: join(DOWNLOADS, 'WhatsApp Image 2026-12-20 at 12.08.28 PM.jpeg'),
    img_storage: `${RID}/car-044/ajo-mix-en-pasta-01.jpeg`,
    img_content_type: 'image/jpeg',
    category_id: CAT_ESPECIAS,
    is_published: false,
  },
  {
    source_ref: 'CAR-045',
    name: 'Pasta de ajo Carmela',
    peso_g: 50,
    base_price_cents: 53,
    codigo: '750606591627',
    descripcion: 'Pasta de ajo Carmela. Presentación de 50 g.',
    img_local: join(DOWNLOADS, 'WhatsApp Image 2026-12-20 at 12.11.38 PM.jpeg'),
    img_storage: `${RID}/car-045/pasta-de-ajo-carmela-01.jpeg`,
    img_content_type: 'image/jpeg',
    category_id: CAT_ESPECIAS,
    is_published: false,
  },
];

for (const p of NEW_PRODUCTS) {
  log(`\n  ${p.source_ref} — ${p.name} (${p.peso_g} g) — $${p.base_price_cents / 100}`);

  // Verificar si ya existe en catalog_import_refs
  const { data: existingRef } = await svc.from('catalog_import_refs')
    .select('product_id')
    .eq('restaurant_id', RID)
    .eq('source_ref', p.source_ref)
    .maybeSingle();

  let productId = existingRef?.product_id ?? null;

  if (productId) {
    // Producto ya existe — actualizar
    log(`    Producto existente: ${productId}`);
    if (!DRY_RUN) {
      const { error: updErr } = await svc.from('products').update({
        name: p.name,
        description: p.descripcion,
        base_price_cents: p.base_price_cents,
        image_fit: 'contain',
      }).eq('id', productId).eq('restaurant_id', RID);
      if (updErr) { warn(`    Actualización: ${updErr.message}`); continue; }
      ok(`    Actualizado`);
    } else {
      dry(`    Actualizaría: name="${p.name}", price=${p.base_price_cents}c`);
    }
  } else {
    // Crear producto nuevo
    if (DRY_RUN) {
      dry(`    Crearía producto via upsert_product_admin`);
      productId = `dry-${p.source_ref}`;
    } else {
      // Calcular posición
      const { count: pos } = await svc.from('products')
        .select('*', { count: 'exact', head: true })
        .eq('restaurant_id', RID)
        .eq('category_id', p.category_id)
        .is('deleted_at', null);

      const { data: newPid, error: createErr } = await svc.rpc('upsert_product_admin', {
        p_restaurant_id: RID,
        p_product: {
          category_id:      p.category_id,
          name:             p.name,
          description:      p.descripcion,
          base_price_cents: p.base_price_cents,
          is_available:     true,
          is_published:     p.is_published,
          position:         pos ?? 99,
          image_fit:        'contain',
        },
        p_variants:      [],
        p_option_groups: [],
      });
      if (createErr) { warn(`    Crear: ${createErr.message}`); continue; }
      productId = newPid;
      ok(`    Creado: ${productId}`);

      // Registrar en catalog_import_refs
      await svc.from('catalog_import_refs').insert({
        restaurant_id: RID,
        product_id:    productId,
        source_ref:    p.source_ref,
        batch_key:     BATCH,
      }).then(({ error: refErr }) => {
        if (refErr && !refErr.message.includes('duplicate')) warn(`    import_ref: ${refErr.message}`);
      });
    }
  }

  // ── Variante de presentación ──────────────────────────────────
  const variantName = `${p.peso_g} g`;
  const { data: existingVariant } = await svc.from('product_variants')
    .select('id')
    .eq('product_id', productId)
    .eq('name', variantName)
    .maybeSingle();

  if (existingVariant) {
    skip(`    Variante "${variantName}" ya existe`);
  } else if (DRY_RUN) {
    dry(`    Añadiría variante "${variantName}" a $${p.base_price_cents / 100}`);
  } else {
    const { error: vErr } = await svc.from('product_variants').insert({
      product_id:    productId,
      restaurant_id: RID,
      name:          variantName,
      price_cents:   p.base_price_cents,
      is_available:  true,
      position:      0,
    });
    if (vErr) warn(`    Variante: ${vErr.message}`);
    else ok(`    Variante "${variantName}" añadida`);
  }

  // ── Imagen ────────────────────────────────────────────────────
  if (!existsSync(p.img_local)) {
    warn(`    Imagen no encontrada: ${p.img_local}`);
    continue;
  }

  // Verificar si la imagen ya está en storage
  const { data: existingImg } = await svc.from('product_images')
    .select('id, storage_path')
    .eq('product_id', productId)
    .maybeSingle();

  if (existingImg && existingImg.storage_path === p.img_storage) {
    skip(`    Imagen ya registrada: ${p.img_storage}`);
    continue;
  }

  if (DRY_RUN) {
    dry(`    Subiría imagen → ${p.img_storage}`);
    continue;
  }

  // Subir imagen (upsert para idempotencia)
  const buf = readFileSync(p.img_local);
  const { error: imgUpErr } = await svc.storage.from('product-images')
    .upload(p.img_storage, buf, { contentType: p.img_content_type, upsert: true });

  if (imgUpErr) {
    warn(`    Upload imagen: ${imgUpErr.message}`);
    continue;
  }

  // Limpiar registros previos de imagen (si había otro path)
  if (existingImg) {
    await svc.from('product_images').delete().eq('id', existingImg.id);
  }

  // Registrar imagen
  const { error: imgRecErr } = await svc.from('product_images').insert({
    product_id:    productId,
    restaurant_id: RID,
    storage_path:  p.img_storage,
    alt_text:      p.name,
    position:      0,
  });
  if (imgRecErr) warn(`    Registrar imagen: ${imgRecErr.message}`);
  else ok(`    Imagen subida y registrada`);
}

// ── Resumen ──────────────────────────────────────────────────────
step('Resumen');

if (!DRY_RUN) {
  // Verificación final
  const { data: cfg } = await svc.from('restaurant_config')
    .select('orders_enabled, description')
    .eq('restaurant_id', RID)
    .single();
  log(`  orders_enabled: ${cfg?.orders_enabled}`);
  log(`  Descripción actualizada: ${!!cfg?.description?.includes('Falcón')}`);

  const { count: varCount } = await svc.from('product_variants')
    .select('*', { count: 'exact', head: true })
    .eq('restaurant_id', RID);
  log(`  Variantes totales en DB: ${varCount}`);

  const { data: newProds } = await svc.from('catalog_import_refs')
    .select('source_ref, product_id')
    .eq('restaurant_id', RID)
    .in('source_ref', ['CAR-041', 'CAR-044', 'CAR-045']);
  log(`  Productos creados/verificados: ${newProds?.map(r => r.source_ref).join(', ')}`);

  // Verificar cálculo de referencia
  const { data: v1 } = await svc.from('product_variants').select('price_cents').eq('restaurant_id', RID).eq('name', '500 g').limit(1).single();
  const { data: v2 } = await svc.from('product_variants').select('price_cents').eq('restaurant_id', RID).eq('name', '50 g').limit(1).single();
  log(`\n  Cálculo de referencia (a modo de verificación):`);
  log(`  Sal Dorada 500g: ${(v1?.price_cents ?? 0) / 100} USD`);
  log(`  Presentación 50g (Ajo o Pasta): ${(v2?.price_cents ?? 0) / 100} USD`);
}

log(`  Variantes añadidas esta ejecución: ${variantsAdded}`);
log(`  Modo: ${DRY_RUN ? 'DRY RUN' : 'REAL'}`);

if (DRY_RUN) log('\nEjecuta con --run para aplicar los cambios reales.\n');
else log('\n✅ Setup completado.\n');
