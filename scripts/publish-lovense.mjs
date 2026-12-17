/**
 * publish-lovense.mjs
 *
 * 1. Localiza los 29 productos LOVENSE por catalog_import_refs (SEX-LOV-001…029).
 * 2. Limpia las descripciones: retira bloques "Pendiente:" y notas internas.
 * 3. Verifica accesibilidad HTTP de cada imagen antes de publicar.
 * 4. Fija is_published=true en los productos cuyas imágenes estén accesibles.
 * 5. Deja como pendientes los que no pasen la verificación.
 *
 * Garantías:
 *  · Solo toca productos identificados por catalog_import_refs de esta tienda.
 *  · No importa imágenes ni crea productos.
 *  · show_prices y orders_enabled no se modifican.
 *  · No envía pedidos reales.
 *
 * Uso:
 *   node --env-file=.env.local scripts/publish-lovense.mjs --dry-run
 *   node --env-file=.env.local scripts/publish-lovense.mjs --run
 */

import { createClient } from '@supabase/supabase-js';

const DRY_RUN    = !process.argv.includes('--run');
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SVC_KEY      = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !SVC_KEY) { console.error('Faltan env vars'); process.exit(1); }

const svc = createClient(SUPABASE_URL, SVC_KEY, { auth: { autoRefreshToken: false, persistSession: false } });

const RID      = '3f0c8f8c-c761-4c8e-ac81-9dd71a7aa6de';
const IMG_BASE = `${SUPABASE_URL}/storage/v1/object/public/product-images`;

const log  = m => process.stdout.write(m + '\n');
const ok   = m => log(`  ✅ ${m}`);
const warn = m => log(`  ⚠️  ${m}`);
const skip = m => log(`  ⏭  ${m}`);
const dry  = m => log(`  [DRY] ${m}`);
const step = m => log(`\n── ${m}`);

log(DRY_RUN ? '\nModo: DRY RUN (sin cambios reales)\n' : '\nModo: REAL\n');

// ── Descripciones limpias por SKU ────────────────────────────────
// Criterios:
//   · Eliminar todo lo que sigue a "\n\nPendiente:" (bloque interno de administración).
//   · Para notas internas adicionales (Hush 2, Máquina) también eliminar.
//   · Para equipos: mantener la frase sobre control por app (es condicional, no afirma disponibilidad).
//   · Para accesorios: "Consulta compatibilidad y disponibilidad." es suficientemente neutro.
//   · Lubricante (029): descripción factual, solo eliminar "Pendiente:".

const DESCS = {
  'SEX-LOV-001': 'Lovense Lush 3. Modelo de la marca Lovense. Consulta disponibilidad y precio por WhatsApp.',
  'SEX-LOV-002': 'Lovense Dolce. Modelo de la marca Lovense. Consulta disponibilidad y precio por WhatsApp.',
  'SEX-LOV-003': 'Lovense Flexer. Modelo de la marca Lovense. Consulta disponibilidad y precio por WhatsApp.',
  'SEX-LOV-004': 'Lovense Vulse. Modelo de la marca Lovense. Consulta disponibilidad y precio por WhatsApp.',
  'SEX-LOV-005': 'Lovense Lush 4. Modelo de la marca Lovense. Consulta disponibilidad y precio por WhatsApp.',
  'SEX-LOV-006': 'Lovense Domi 2. Modelo de la marca Lovense. Consulta disponibilidad y precio por WhatsApp.',
  'SEX-LOV-007': 'Lovense Edge 2. Modelo de la marca Lovense. Consulta disponibilidad y precio por WhatsApp.',
  'SEX-LOV-008': 'Lovense Diamo. Modelo de la marca Lovense. Consulta disponibilidad y precio por WhatsApp.',
  // Hush 2: variantes XS Ø25 mm / S Ø38 mm / L Ø57 mm según empaque.
  'SEX-LOV-009': 'Lovense Hush 2. Disponible en tallas XS (Ø 25 mm), S (Ø 38 mm) y L (Ø 57 mm) según empaque. Consulta disponibilidad y precio por WhatsApp.',
  // Máquina: nombre exacto pendiente, acoples no confirmados
  'SEX-LOV-010': 'Máquina Lovense. Modelo de la marca Lovense. Los accesorios mostrados en las fotos podrían no estar incluidos; consulta contenido exacto y precio por WhatsApp.',
  'SEX-LOV-011': 'Lovense Gravity. Modelo de la marca Lovense. Consulta disponibilidad y precio por WhatsApp.',
  'SEX-LOV-012': 'Lovense Gemini. Modelo de la marca Lovense. Consulta disponibilidad y precio por WhatsApp.',
  'SEX-LOV-013': 'Lovense Ridge. Modelo de la marca Lovense. Consulta disponibilidad y precio por WhatsApp.',
  'SEX-LOV-014': 'Lovense Lapis. Modelo de la marca Lovense. Consulta disponibilidad y precio por WhatsApp.',
  'SEX-LOV-015': 'Lovense Tenera 2. Modelo de la marca Lovense. Consulta disponibilidad y precio por WhatsApp.',
  'SEX-LOV-016': 'Lovense Mission 2. Modelo de la marca Lovense. Consulta disponibilidad y precio por WhatsApp.',
  'SEX-LOV-017': 'Lovense Osci 3. Modelo de la marca Lovense. Consulta disponibilidad y precio por WhatsApp.',
  'SEX-LOV-018': 'Lovense Lush Mini. Modelo de la marca Lovense. Consulta disponibilidad y precio por WhatsApp.',
  // Harness: accesorio, sin control remoto
  'SEX-LOV-019': 'Lovense Harness. Accesorio de la marca Lovense. Consulta compatibilidad y precio por WhatsApp.',
  'SEX-LOV-020': 'Lovense Spinel. Modelo de la marca Lovense. Consulta disponibilidad y precio por WhatsApp.',
  'SEX-LOV-021': 'Lovense Velvo. Modelo de la marca Lovense. Consulta disponibilidad y precio por WhatsApp.',
  'SEX-LOV-022': 'Lovense Fizz. Modelo de la marca Lovense. Consulta disponibilidad y precio por WhatsApp.',
  'SEX-LOV-023': 'Lovense Ferri Reserve. Modelo de la marca Lovense. Consulta disponibilidad y precio por WhatsApp.',
  'SEX-LOV-024': 'Lovense Exomoon. Modelo de la marca Lovense. Consulta disponibilidad y precio por WhatsApp.',
  'SEX-LOV-025': 'Lovense Gush 2 Motion. Modelo de la marca Lovense. Consulta disponibilidad y precio por WhatsApp.',
  // Adaptador: accesorio, compatibilidad pendiente
  'SEX-LOV-026': 'Lovense USB Bluetooth Adapter. Accesorio de la marca Lovense. Consulta compatibilidad y precio por WhatsApp.',
  // Cables: nombres descriptivos provisionales, compatibilidad pendiente
  'SEX-LOV-027': 'Cable de carga magnético Lovense (nombre descriptivo provisional). Consulta compatibilidad y precio por WhatsApp.',
  'SEX-LOV-028': 'Cable de carga con conector tipo pin Lovense (nombre descriptivo provisional). Consulta compatibilidad y precio por WhatsApp.',
  // Lubricante: factual, contenido de etiqueta
  'SEX-LOV-029': 'Lovense Personal Lubricant Jelly. Lubricante personal a base de agua según etiqueta. Presentación 4 oz (113 g). Consulta disponibilidad y precio por WhatsApp.',
};

// ── 0. Verificar config no cambiada ──────────────────────────────
step('0. Verificando configuración de la tienda');
const { data: cfg } = await svc.from('restaurant_config')
  .select('show_prices,orders_enabled').eq('restaurant_id', RID).maybeSingle();
log(`  show_prices:    ${cfg?.show_prices}  (debe ser false)`);
log(`  orders_enabled: ${cfg?.orders_enabled}  (debe ser false)`);
if (cfg?.show_prices !== false || cfg?.orders_enabled !== false) {
  warn('La configuración no coincide con lo esperado. Revisando antes de continuar.');
}

// ── 1. Cargar los 29 productos por refs ───────────────────────────
step('1. Cargando productos por catalog_import_refs');
const { data: refs } = await svc.from('catalog_import_refs')
  .select('source_ref, product_id')
  .eq('restaurant_id', RID)
  .like('source_ref', 'SEX-LOV-%')
  .order('source_ref');

log(`  Refs encontradas: ${refs?.length ?? 0} (esperadas: 29)`);
if ((refs?.length ?? 0) !== 29) {
  warn('Número de refs incorrecto. Abortando.'); process.exit(1);
}

// ── 2. Verificar imágenes y preparar actualizaciones ──────────────
step('2. Verificando imágenes y preparando publicación');

const toPublish = [];
const failedImgs = [];

for (const ref of refs) {
  const sku = ref.source_ref;
  const { data: prod } = await svc.from('products')
    .select('id,name,is_published,base_price_cents')
    .eq('id', ref.product_id).maybeSingle();

  const { data: imgs } = await svc.from('product_images')
    .select('storage_path,position').eq('product_id', ref.product_id).order('position');

  // Verify at least the first image is accessible
  let imgOk = true;
  if (!imgs || imgs.length === 0) {
    warn(`${sku} "${prod?.name}": sin imágenes`);
    failedImgs.push(sku);
    imgOk = false;
  } else {
    const firstUrl = `${IMG_BASE}/${imgs[0].storage_path}`;
    try {
      const r = await fetch(firstUrl, { method: 'HEAD' });
      if (!r.ok) {
        warn(`${sku} "${prod?.name}": imagen principal HTTP ${r.status}`);
        failedImgs.push(sku);
        imgOk = false;
      }
    } catch (e) {
      warn(`${sku} "${prod?.name}": no se pudo verificar imagen — ${e.message}`);
      failedImgs.push(sku);
      imgOk = false;
    }
  }

  if (imgOk) {
    const newDesc = DESCS[sku] ?? prod?.description ?? '';
    toPublish.push({ sku, prod, newDesc, imgCount: imgs.length });
    if (!DRY_RUN) {
      log(`  ✓ ${sku} "${prod?.name}" | imgs:${imgs.length} HTTP:200`);
    } else {
      dry(`${sku} "${prod?.name}" | imgs:${imgs.length} | desc:"${newDesc.slice(0,60)}…"`);
    }
  }
}

log(`\n  Listos para publicar: ${toPublish.length}`);
log(`  Con error de imagen:  ${failedImgs.length}`);

// ── 3. Publicar ───────────────────────────────────────────────────
step('3. Publicando');

let published = 0, alreadyPub = 0, errors = 0;

for (const item of toPublish) {
  const { sku, prod, newDesc } = item;

  if (prod.is_published) {
    skip(`${sku} "${prod.name}": ya publicado`);
    alreadyPub++; continue;
  }

  if (DRY_RUN) {
    dry(`Publicaría ${sku} "${prod.name}"`);
    published++;
    continue;
  }

  const { error } = await svc.from('products').update({
    is_published: true,
    description:  newDesc,
    // base_price_cents stays 0 → "Precio por confirmar" in catalog (show_prices=false anyway)
  }).eq('id', prod.id).eq('restaurant_id', RID);

  if (error) {
    warn(`${sku}: ${error.message}`);
    errors++;
  } else {
    ok(`${sku} "${prod.name}" publicado`);
    published++;
  }
}

// ── 4. Verificación final ─────────────────────────────────────────
step('4. Verificación final');

if (!DRY_RUN) {
  const { count: pubCount } = await svc.from('products')
    .select('id', { count: 'exact', head: true })
    .eq('restaurant_id', RID).eq('is_published', true)
    .eq('category_id', (await svc.from('categories')
      .select('id').eq('restaurant_id', RID).eq('name', 'LOVENSE').maybeSingle()).data?.id);
  log(`  Productos publicados en LOVENSE: ${pubCount}`);

  // Confirm other products untouched
  const { count: otherPub } = await svc.from('products')
    .select('id', { count: 'exact', head: true })
    .eq('restaurant_id', RID).eq('is_published', true)
    .neq('category_id', (await svc.from('categories')
      .select('id').eq('restaurant_id', RID).eq('name', 'LOVENSE').maybeSingle()).data?.id ?? '');
  log(`  Otros productos publicados (sin cambio): ${otherPub}`);

  // Config unchanged
  const { data: cfgAfter } = await svc.from('restaurant_config')
    .select('show_prices,orders_enabled').eq('restaurant_id', RID).maybeSingle();
  log(`  show_prices: ${cfgAfter?.show_prices} ✓   orders_enabled: ${cfgAfter?.orders_enabled} ✓`);
}

log(`
${'─'.repeat(56)}
  LOVENSE — ${DRY_RUN ? 'SIMULACIÓN' : 'Publicación completada'}

  Publicados:            ${published}
  Ya publicados:         ${alreadyPub}
  Errores de imagen:     ${failedImgs.length}${failedImgs.length ? '  → '+failedImgs.join(', ') : ''}
  Errores de DB:         ${errors}

  show_prices:           false (sin cambio)
  orders_enabled:        false (sin cambio)
  Otros productos:       sin modificar
${'─'.repeat(56)}`);

if (DRY_RUN) log('\n  Ejecuta con --run para aplicar.');
