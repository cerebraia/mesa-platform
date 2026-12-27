/**
 * setup-alinos-carmela-v4.mjs — Actualización Aliños Carmela, lote diciembre 2026.
 *
 * Conciliación verificada (ver LEEME.md del paquete y sesión de revisión 2026-12-26):
 *
 * Las "tinas" mencionadas eran envases grandes (120 g) con sus propios registros
 * en la DB (CAR-033, CAR-034, CAR-035). Los productos CAR-012, CAR-026, CAR-027
 * y CAR-030 son bolsas/sachets distintos que se CONSERVAN sin cambio.
 *
 * ACTUALIZADOS (registro existente conservado):
 *   CAR-046  Aliño Ahumado Carmela 90 g      — rename + imagen v4
 *   CAR-034  Bicarbonato de Sodio 100 g 180c — tina real restaurada → frasco
 *   CAR-035  Polvo de Hornear Carmela 100g 190c — tina real restaurada → frasco
 *   CAR-036  Aliño preparado 200 g            — precio 85c → 130c (imagen sin cambio)
 *
 * RESTAURADO SIN CAMBIO:
 *   CAR-033  Comino Completo 120 g            — restaurar si fue eliminado incorrectamente
 *
 * NUEVOS (publicados):
 *   CAR-047  Aliño Preparado Carmela 90 g     85c
 *   CAR-048  Pasta de Ajo Carmela 100 g      129c  (distinta de CAR-045 de 50 g)
 *   CAR-049  Semillas de Linaza Carmela 35 g  38c
 *   CAR-050  Aliño Preparado Carmela 500 g   300c
 *   CAR-051  Adobo Completo Carmela 100 g     75c  (no había tina de Adobo en la DB)
 *   CAR-052  Sabroseador Carmela 90 g        175c  (no había tina de Sabroseador en la DB)
 *
 * CONSERVADOS SIN MODIFICACIÓN (bolsas/sachets — no eran tinas):
 *   CAR-012  Adobo completo Carmela 30 g     20c
 *   CAR-026  Sabroseador 50 g                65c
 *   CAR-027  Polvo para hornear 60 g         67c
 *   CAR-030  Bicarbonato de sodio 30 g       39c
 *   CAR-045  Pasta de ajo Carmela 50 g       53c  (distinta de la 100 g)
 *   CAR-044  Ajo mix en pasta 50 g           66c
 *   CAR-003  Semillas de Chía               128c
 *   ...y el resto del catálogo.
 *
 * Suma de verificación: 85+130+129+38+300+75+175+180+190+130 = 1432 c = $14.32 USD
 *
 * Idempotente: compara valores actuales antes de escribir.
 * Acotado al restaurant_id de alinos-carmela; no toca otras tiendas.
 *
 * Uso:
 *   node --env-file=.env.local scripts/setup-alinos-carmela-v4.mjs --dry-run
 *   node --env-file=.env.local scripts/setup-alinos-carmela-v4.mjs --run
 */
import { createClient }             from '@supabase/supabase-js';
import { readFileSync, existsSync } from 'fs';
import { join, dirname }            from 'path';
import { fileURLToPath }            from 'url';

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

const RID     = 'c2b8a500-1a4d-4c12-8387-97d2b1929738'; // alinos-carmela
const BATCH   = 'carmela-v4-2026-12';
const PKG_DIR = join(__dirname, '..', 'catalogos', 'Alinos_Carmela_Completo', 'Alinos_Carmela_Actualizacion_v4');
const IMGS    = join(PKG_DIR, 'imagenes');

const CAT_ESP  = 'b293f889-bdc0-4136-8b69-6b9e0ae555c1'; // Especias y condimentos
const CAT_SEM  = 'b850bb2f-14b3-4923-ae3a-1efcb9d36107'; // Semillas

const log  = m => process.stdout.write(m + '\n');
const ok   = m => log(`  ✅ ${m}`);
const warn = m => log(`  ⚠️  ${m}`);
const skip = m => log(`  ⏭  ${m}`);
const dry  = m => log(`  [DRY] ${m}`);
const step = m => log(`\n── ${m}`);

log(DRY_RUN
  ? '\n╔══ DRY RUN ══════════════════════════════╗\n║ Sin cambios reales                      ║\n╚═════════════════════════════════════════╝\n'
  : '\n╔══ REAL ═════════════════════════════════╗\n║ Aplicando cambios en producción         ║\n╚═════════════════════════════════════════╝\n');

// ── 0. Verificar restaurante ─────────────────────────────────────────────────
step('0. Restaurante');
const { data: rest } = await svc.from('restaurants').select('id,name,slug').eq('id', RID).single();
if (!rest) { log('❌ Restaurante no encontrado'); process.exit(1); }
log(`  "${rest.name}" (${rest.slug})`);

// ── Helpers ──────────────────────────────────────────────────────────────────

async function updateProduct(pid, fields, label) {
  if (DRY_RUN) { dry(`Actualizaría ${label}: ${JSON.stringify(fields)}`); return; }
  const { error } = await svc.from('products').update(fields).eq('id', pid).eq('restaurant_id', RID);
  if (error) warn(`update ${label}: ${error.message}`);
  else ok(`${label} actualizado`);
}

async function upsertImage(pid, camKey, storagePath, altText) {
  const imgFile = join(IMGS, camKey + '.webp');
  if (!existsSync(imgFile)) { warn(`Imagen no encontrada: ${imgFile}`); return; }
  const { data: existing } = await svc.from('product_images')
    .select('id, storage_path').eq('product_id', pid).eq('position', 0).maybeSingle();
  if (existing?.storage_path === storagePath) {
    skip(`Imagen ya apunta a ${storagePath.split('/').pop()}`);
    return;
  }
  if (DRY_RUN) { dry(`Subiría/actualizaría imagen → ${storagePath.split('/').pop()}`); return; }
  const buf = readFileSync(imgFile);
  const { error: upErr } = await svc.storage.from('product-images')
    .upload(storagePath, buf, { contentType: 'image/webp', upsert: true });
  if (upErr) { warn(`upload ${camKey}: ${upErr.message}`); return; }
  if (existing) {
    const { error } = await svc.from('product_images')
      .update({ storage_path: storagePath, alt_text: altText }).eq('id', existing.id);
    if (error) warn(`img_record update: ${error.message}`);
    else ok(`Imagen actualizada → ${storagePath.split('/').pop()}`);
  } else {
    const { error } = await svc.from('product_images').insert({
      product_id: pid, restaurant_id: RID,
      storage_path: storagePath, alt_text: altText, position: 0,
    });
    if (error) warn(`img_record insert: ${error.message}`);
    else ok(`Imagen insertada → ${storagePath.split('/').pop()}`);
  }
}

// ── 1. CAR-033 Comino Completo — restaurar si fue eliminado ─────────────────
step('1. CAR-033 · Comino Completo 120 g — restaurar si está eliminado');
{
  const PID = '6e636b20-9c22-4559-9910-4b695e678370';
  const { data: p } = await svc.from('products').select('name, deleted_at').eq('id', PID).single();
  if (p.deleted_at) {
    log(`  Encontrado con deleted_at=${p.deleted_at} — restaurando`);
    if (DRY_RUN) dry('Restauraría deleted_at = null');
    else {
      const { error } = await svc.from('products').update({ deleted_at: null }).eq('id', PID).eq('restaurant_id', RID);
      if (error) warn(`restore CAR-033: ${error.message}`);
      else ok('Comino Completo 120 g restaurado (pub=false, sin cambios de contenido)');
    }
  } else {
    skip('CAR-033 ya está activo (no eliminado)');
  }
}

// ── 2. CAR-046 Aliño Ahumado — rename + imagen v4 ───────────────────────────
step('2. CAR-046 · Aliño Ahumado Carmela 90 g — rename + imagen v4');
{
  const PID = '5df0e02a-4f5d-4716-a774-96bfd1680b0c';
  const { data: p } = await svc.from('products').select('name, base_price_cents, is_published, image_fit').eq('id', PID).single();
  const { data: vs } = await svc.from('product_variants').select('id, name, price_cents').eq('product_id', PID);
  log(`  Actual: "${p.name}" ${p.base_price_cents}c pub=${p.is_published}`);

  const fields = {};
  if (p.name !== 'Aliño Ahumado Carmela 90 g') fields.name = 'Aliño Ahumado Carmela 90 g';
  if (p.image_fit !== 'contain')               fields.image_fit = 'contain';
  if (!p.is_published)                          fields.is_published = true;
  if (Object.keys(fields).length > 0) await updateProduct(PID, fields, 'CAR-046');
  else skip('Nombre y fit ya correctos');

  if (p.base_price_cents !== 130) await updateProduct(PID, { base_price_cents: 130 }, 'CAR-046 precio');
  else skip('Precio 130c ya correcto');

  if (vs[0] && (vs[0].price_cents !== 130 || vs[0].name !== '90 g')) {
    if (DRY_RUN) dry('Actualizaría variante → 90 g=130c');
    else { await svc.from('product_variants').update({ price_cents: 130, name: '90 g' }).eq('id', vs[0].id); ok('Variante 90g=130c'); }
  } else skip('Variante ya correcta');

  await upsertImage(PID, 'CAM-ACT-02', `${RID}/car-046/alino-ahumado-carmela-v4.webp`, 'Aliño Ahumado Carmela 90 g');
}

// ── 3. CAR-034 Bicarbonato 120g tina → Bicarbonato 100g frasco ──────────────
step('3. CAR-034 · Bicarbonato 120g (tina real) → Bicarbonato de Sodio 100 g, 180c');
{
  const PID = '596eef83-9e19-4b8c-859b-fb388e3b3e3c';
  const { data: p } = await svc.from('products').select('name, base_price_cents, is_published, image_fit, deleted_at').eq('id', PID).single();
  const { data: vs } = await svc.from('product_variants').select('id, name, price_cents').eq('product_id', PID);
  log(`  Actual: "${p.name}" ${p.base_price_cents}c pub=${p.is_published} deleted=${!!p.deleted_at}`);

  const newName = 'Bicarbonato de Sodio (Soda) Carmela 100 g';
  const fields = {};
  if (p.deleted_at)                    fields.deleted_at = null;
  if (p.name !== newName)              fields.name = newName;
  if (p.base_price_cents !== 180)      fields.base_price_cents = 180;
  if (!p.is_published)                 fields.is_published = true;
  if (p.image_fit !== 'contain')       fields.image_fit = 'contain';
  if (Object.keys(fields).length > 0) await updateProduct(PID, fields, 'CAR-034');
  else skip('CAR-034 ya correcto');

  if (vs[0] && (vs[0].price_cents !== 180 || vs[0].name !== '100 g')) {
    if (DRY_RUN) dry('Actualizaría variante → 100 g=180c');
    else { await svc.from('product_variants').update({ price_cents: 180, name: '100 g' }).eq('id', vs[0].id); ok('Variante 100g=180c'); }
  } else skip('Variante ya correcta');

  await upsertImage(PID, 'CAM-ACT-09', `${RID}/car-034/bicarbonato-sodio-100g-v4.webp`, 'Bicarbonato de Sodio (Soda) Carmela 100 g');
}

// ── 4. CAR-035 Polvo 120g tina → Polvo de Hornear 100g frasco ───────────────
step('4. CAR-035 · Polvo para hornear 120g (tina real) → Polvo de Hornear 100 g, 190c');
{
  const PID = '15605e71-0ec3-472f-8fb7-a4c92328af6f';
  const { data: p } = await svc.from('products').select('name, base_price_cents, is_published, image_fit, deleted_at').eq('id', PID).single();
  const { data: vs } = await svc.from('product_variants').select('id, name, price_cents').eq('product_id', PID);
  log(`  Actual: "${p.name}" ${p.base_price_cents}c pub=${p.is_published} deleted=${!!p.deleted_at}`);

  const newName = 'Polvo de Hornear Carmela 100 g';
  const fields = {};
  if (p.deleted_at)               fields.deleted_at = null;
  if (p.name !== newName)         fields.name = newName;
  if (p.base_price_cents !== 190) fields.base_price_cents = 190;
  if (!p.is_published)            fields.is_published = true;
  if (p.image_fit !== 'contain')  fields.image_fit = 'contain';
  if (Object.keys(fields).length > 0) await updateProduct(PID, fields, 'CAR-035');
  else skip('CAR-035 ya correcto');

  if (vs[0] && (vs[0].price_cents !== 190 || vs[0].name !== '100 g')) {
    if (DRY_RUN) dry('Actualizaría variante → 100 g=190c');
    else { await svc.from('product_variants').update({ price_cents: 190, name: '100 g' }).eq('id', vs[0].id); ok('Variante 100g=190c'); }
  } else skip('Variante ya correcta');

  await upsertImage(PID, 'CAM-ACT-08', `${RID}/car-035/polvo-hornear-100g-v4.webp`, 'Polvo de Hornear Carmela 100 g');
}

// ── 5. CAR-036 Aliño preparado 200 g — solo precio ──────────────────────────
step('5. CAR-036 · Aliño preparado 200 g — precio → 130c (imagen sin cambio)');
{
  const PID = '392b9275-dcc6-46f8-ba34-4f8d82dcd52d';
  const VID = '45e92311-08ff-4bf5-b10e-e94ac365bfa1';
  const { data: p } = await svc.from('products').select('base_price_cents').eq('id', PID).single();
  const { data: v } = await svc.from('product_variants').select('price_cents').eq('id', VID).single();
  log(`  Actual: base=${p.base_price_cents}c variante=${v.price_cents}c`);
  if (p.base_price_cents !== 130) await updateProduct(PID, { base_price_cents: 130 }, 'CAR-036 base');
  else skip('base_price_cents ya es 130c');
  if (v.price_cents !== 130) {
    if (DRY_RUN) dry('Actualizaría variante 200g → 130c');
    else { await svc.from('product_variants').update({ price_cents: 130 }).eq('id', VID); ok('Variante 200g → 130c'); }
  } else skip('Variante 200g ya es 130c');
}

// ── 6-11. Nuevos productos ───────────────────────────────────────────────────
const NUEVOS = [
  { ref: 'CAR-047', name: 'Aliño Preparado Carmela 90 g',     catId: CAT_ESP, price: 85,  var: '90 g',  camKey: 'CAM-ACT-01', img: 'car-047/alino-preparado-90g-v4.webp'    },
  { ref: 'CAR-048', name: 'Pasta de Ajo Carmela 100 g',       catId: CAT_ESP, price: 129, var: '100 g', camKey: 'CAM-ACT-03', img: 'car-048/pasta-de-ajo-100g-v4.webp',
    note: '100 g distinta de CAR-045 (50 g). No usar código 750606591627.' },
  { ref: 'CAR-049', name: 'Semillas de Linaza Carmela 35 g',  catId: CAT_SEM, price: 38,  var: '35 g',  camKey: 'CAM-ACT-04', img: 'car-049/linaza-35g-v4.webp'             },
  { ref: 'CAR-050', name: 'Aliño Preparado Carmela 500 g',    catId: CAT_ESP, price: 300, var: '500 g', camKey: 'CAM-ACT-05', img: 'car-050/alino-preparado-500g-v4.webp'  },
  { ref: 'CAR-051', name: 'Adobo Completo Carmela 100 g',     catId: CAT_ESP, price: 75,  var: '100 g', camKey: 'CAM-ACT-06', img: 'car-051/adobo-completo-100g-v4.webp',
    note: 'Sin tina equivalente en la DB; SKU completamente nuevo.' },
  { ref: 'CAR-052', name: 'Sabroseador Carmela 90 g',         catId: CAT_ESP, price: 175, var: '90 g',  camKey: 'CAM-ACT-07', img: 'car-052/sabroseador-90g-v4.webp',
    note: 'Sin tina 120g en la DB; SKU completamente nuevo.' },
];

for (const item of NUEVOS) {
  step(`${item.ref} · ${item.name}, ${item.price}c`);
  if (item.note) log(`  · Nota: ${item.note}`);

  const { data: ref } = await svc.from('catalog_import_refs')
    .select('product_id').eq('restaurant_id', RID).eq('source_ref', item.ref).maybeSingle();
  let pid = ref?.product_id ?? null;

  if (pid) {
    skip(`${item.ref} ya registrado (${pid.slice(0,8)})`);
    const { data: p } = await svc.from('products').select('name, base_price_cents, is_published').eq('id', pid).single();
    const flds = {};
    if (p.base_price_cents !== item.price) flds.base_price_cents = item.price;
    if (p.name !== item.name)             flds.name = item.name;
    if (!p.is_published)                   flds.is_published = true;
    if (Object.keys(flds).length > 0) await updateProduct(pid, flds, `${item.ref} corrección`);
    else skip('Precio y nombre ya correctos');
  } else {
    if (DRY_RUN) {
      dry(`Crearía "${item.name}" (${item.ref}) a ${item.price}c, is_published=true`);
      pid = `dry-${item.ref}`;
    } else {
      const { data: prod, error } = await svc.rpc('upsert_product_admin', {
        p_restaurant_id: RID,
        p_product: {
          category_id: item.catId, name: item.name, description: null,
          base_price_cents: item.price, is_available: true, is_published: true, image_fit: 'contain',
        },
        p_variants:      [{ name: item.var, price_cents: item.price, is_available: true, position: 0 }],
        p_option_groups: [],
      });
      if (error) { warn(`crear ${item.ref}: ${error.message}`); continue; }
      pid = prod;
      ok(`Producto creado: ${item.ref} "${item.name}" (${pid.slice(0,8)})`);
      await svc.from('catalog_import_refs').insert({
        restaurant_id: RID, product_id: pid, source_ref: item.ref, batch_key: BATCH,
      }).then(({ error: re }) => {
        if (re && !re.message.includes('duplicate')) warn(`import_ref: ${re.message}`);
        else ok(`catalog_import_refs: ${item.ref}`);
      });
    }
  }

  await upsertImage(pid, item.camKey, `${RID}/${item.img}`, item.name);
}

// ── Verificación final ────────────────────────────────────────────────────────
step('Verificación final de precios');

const CHECKS = [
  ['CAR-047', null,                                     85,  'Aliño Preparado Carmela 90 g'],
  ['CAR-046', '5df0e02a-4f5d-4716-a774-96bfd1680b0c', 130,  'Aliño Ahumado Carmela 90 g'],
  ['CAR-048', null,                                    129,  'Pasta de Ajo Carmela 100 g'],
  ['CAR-049', null,                                     38,  'Semillas de Linaza Carmela 35 g'],
  ['CAR-050', null,                                    300,  'Aliño Preparado Carmela 500 g'],
  ['CAR-051', null,                                     75,  'Adobo Completo Carmela 100 g'],
  ['CAR-052', null,                                    175,  'Sabroseador Carmela 90 g'],
  ['CAR-034', '596eef83-9e19-4b8c-859b-fb388e3b3e3c', 180,  'Bicarbonato de Sodio (Soda) Carmela 100 g'],
  ['CAR-035', '15605e71-0ec3-472f-8fb7-a4c92328af6f', 190,  'Polvo de Hornear Carmela 100 g'],
  ['CAR-036', '392b9275-dcc6-46f8-ba34-4f8d82dcd52d', 130,  'Aliño preparado 200 g'],
];

const EXPECTED_TOTAL = 85 + 130 + 129 + 38 + 300 + 75 + 175 + 180 + 190 + 130; // 1432c = $14.32
let totalCents = 0;
for (const [ref, knownPid, expected, expectedName] of CHECKS) {
  let pid = knownPid;
  if (!pid) {
    const { data: r } = await svc.from('catalog_import_refs')
      .select('product_id').eq('restaurant_id', RID).eq('source_ref', ref).maybeSingle();
    pid = r?.product_id ?? null;
  }
  if (!pid || pid.startsWith('dry-')) { dry(`${ref}: dry-run`); totalCents += expected; continue; }
  const { data: p } = await svc.from('products').select('name, base_price_cents, is_published').eq('id', pid).single();
  const { data: vs } = await svc.from('product_variants').select('price_cents').eq('product_id', pid).limit(1);
  const baseOk = p.base_price_cents === expected;
  const varOk  = !vs?.length || vs[0].price_cents === expected;
  const nameOk = p.name === expectedName;
  const mark   = baseOk && varOk && nameOk ? '✅' : '⚠️ ';
  log(`  ${mark} ${ref} "${p.name}": base=${p.base_price_cents}c var=${vs?.[0]?.price_cents??'—'}c pub=${p.is_published}`);
  if (!nameOk) warn(`     Nombre esperado: "${expectedName}"`);
  totalCents += p.base_price_cents;
}
const sumMark = totalCents === EXPECTED_TOTAL ? '✅' : '⚠️ ';
log(`\n  ${sumMark} Suma (1 unidad de cada uno): ${totalCents} c = $${(totalCents / 100).toFixed(2)} (esperado $${(EXPECTED_TOTAL / 100).toFixed(2)})`);

// ── Carrito (whatsapp_simple) ────────────────────────────────────────────────
step('Carrito — orders_enabled, checkout_mode, sells_by_weight');
{
  const { data: cfg } = await svc.from('restaurant_config')
    .select('orders_enabled, checkout_mode, sells_by_weight, whatsapp')
    .eq('restaurant_id', RID).single();

  const needsUpdate = !cfg.orders_enabled || cfg.checkout_mode !== 'whatsapp_simple' || cfg.sells_by_weight;
  log(`  orders_enabled=${cfg.orders_enabled}  checkout_mode=${cfg.checkout_mode}  sells_by_weight=${cfg.sells_by_weight}  whatsapp=${cfg.whatsapp}`);

  if (needsUpdate) {
    if (DRY_RUN) dry('Actualizaría: orders_enabled=true, checkout_mode=whatsapp_simple, sells_by_weight=false');
    else {
      const { error } = await svc.from('restaurant_config').update({
        orders_enabled: true,
        checkout_mode: 'whatsapp_simple',
        sells_by_weight: false,
      }).eq('restaurant_id', RID);
      if (error) warn('config carrito: ' + error.message);
      else ok('Carrito configurado: orders_enabled=true, whatsapp_simple, sells_by_weight=false');
    }
  } else {
    skip('Carrito ya configurado correctamente');
  }
}

// ── Conservados — verificación rápida ────────────────────────────────────────
step('Conservados — bolsas y otros no afectados');
for (const [ref, pid, expP, expName] of [
  ['CAR-012', '1e97953b-59aa-4ec1-a649-8ea9fa92b280', 20,  'Adobo completo Carmela 30 g'],
  ['CAR-026', '483fdce1-ac36-4de1-97db-0d88247ebe5e', 65,  'Sabroseador 50 g'],
  ['CAR-027', '81bb169c-b906-4ad2-8bde-70f94e6bd971', 67,  'Polvo para hornear 60 g'],
  ['CAR-030', '3c290218-a9f2-4a03-9395-85e35391d420', 39,  'Bicarbonato de sodio (SODA) 30 g'],
  ['CAR-033', '6e636b20-9c22-4559-9910-4b695e678370', 73,  'Comino Completo 120 g'],
  ['CAR-045', 'e9bc39a1-434b-4e39-bf0d-c21d0e9899eb', 53,  'Pasta de ajo Carmela 50 g'],
  ['CAR-044', '5b4d24b2-7e1d-4589-9db4-2e4be00d8472', 66,  'Ajo mix en pasta 50 g'],
  ['CAR-003', 'c493ab09-f85c-41d1-a942-2605d8f8e031', 128, 'Semillas de Chía'],
]) {
  const { data: p } = await svc.from('products').select('name, base_price_cents, deleted_at').eq('id', pid).single();
  const intact = p.base_price_cents === expP && p.name === expName && !p.deleted_at;
  log(`  ${intact ? '✅' : '⚠️ '} ${ref} "${p.name}" ${p.base_price_cents}c${p.deleted_at ? ' ⚠️ DELETED' : ''}`);
}

if (DRY_RUN) {
  log('\nEjecuta con --run para aplicar los cambios reales.\n');
} else {
  log('\n✅ Script v4 completado.\n');
  log('Pendientes antes de considerar cerrado este lote:');
  log('  · Revisión visual a 390 px y 1280 px en el catálogo.');
  log('  · Cotejar etiquetas de CAM-ACT-02 y CAM-ACT-07 contra originales/ del paquete.');
  log('  · Investigar causa de los deleted_at en CAR-033/034/035 (no fueron este script).');
  log('  · CAR-044 Ajo mix en pasta y CAR-033 Comino Completo — confirmar si requieren publicar.\n');
}
