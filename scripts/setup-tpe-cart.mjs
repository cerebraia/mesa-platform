/**
 * setup-tpe-cart.mjs — Configura el carrito con reglas de venta por peso
 * para Tu Pescado Expresso (restaurant_id: 6e931f64-6545-4772-9b19-504eef3d10fa).
 *
 * Idempotente — se puede ejecutar varias veces sin duplicar datos.
 *
 * Uso:
 *   node --env-file=.env.local scripts/setup-tpe-cart.mjs --dry-run
 *   node --env-file=.env.local scripts/setup-tpe-cart.mjs --run
 */

import { createClient } from '@supabase/supabase-js';

const DRY_RUN = !process.argv.includes('--run');

const URL_SB  = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SVC_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL_SB || !SVC_KEY) {
  console.error('Faltan NEXT_PUBLIC_SUPABASE_URL y/o SUPABASE_SERVICE_ROLE_KEY');
  process.exit(1);
}

const svc = createClient(URL_SB, SVC_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const RESTAURANT_ID = '6e931f64-6545-4772-9b19-504eef3d10fa';

const log  = m => process.stdout.write(m + '\n');
const ok   = m => log(`  ✅ ${m}`);
const warn = m => log(`  ⚠️  ${m}`);
const skip = m => log(`  ⏭  ${m}`);
const dry  = m => log(`  [DRY] ${m}`);
const step = m => log(`\n── ${m}`);

log(DRY_RUN
  ? '\n╔══ DRY RUN ══════════════════════════════╗\n║ Sin cambios reales                      ║\n╚═════════════════════════════════════════╝\n'
  : '\n╔══ REAL ═════════════════════════════════╗\n║ Aplicando cambios en producción         ║\n╚═════════════════════════════════════════╝\n');

// ── Verificar que el restaurante existe ───────────────────────────
step('0. Verificando restaurante');
const { data: restaurant, error: rErr } = await svc
  .from('restaurants')
  .select('id, name, slug, status')
  .eq('id', RESTAURANT_ID)
  .is('deleted_at', null)
  .maybeSingle();

if (rErr) {
  log(`❌ Error al consultar restaurante: ${rErr.message}`);
  process.exit(1);
}
if (!restaurant) {
  log(`❌ No se encontró restaurante con ID ${RESTAURANT_ID}`);
  process.exit(1);
}
log(`  Restaurante: "${restaurant.name}" (${restaurant.slug}) — ${restaurant.status}`);

// ── 1. Actualizar restaurant_config ──────────────────────────────
step('1. Actualizando restaurant_config');

const configUpdates = {
  orders_enabled:   true,
  delivery_enabled: true,
  // checkout_mode se deja sin cambiar (ya es 'whatsapp_simple')
};
log(`  Plan: orders_enabled=true, delivery_enabled=true, checkout_mode sin cambios`);

if (DRY_RUN) {
  dry(`UPDATE restaurant_config SET orders_enabled=true, delivery_enabled=true WHERE restaurant_id='${RESTAURANT_ID}'`);
} else {
  const { error: confErr } = await svc
    .from('restaurant_config')
    .update(configUpdates)
    .eq('restaurant_id', RESTAURANT_ID);

  if (confErr) {
    log(`❌ Error actualizando restaurant_config: ${confErr.message}`);
    process.exit(1);
  }
  ok('restaurant_config actualizado');

  // Verificar checkout_mode
  const { data: conf } = await svc
    .from('restaurant_config')
    .select('checkout_mode, orders_enabled, delivery_enabled')
    .eq('restaurant_id', RESTAURANT_ID)
    .maybeSingle();
  if (conf) {
    log(`  checkout_mode=${conf.checkout_mode}, orders_enabled=${conf.orders_enabled}, delivery_enabled=${conf.delivery_enabled}`);
  }
}

// ── 2. Variantes de peso — definición ────────────────────────────
step('2. Definiendo variantes de peso');

// ── Generadores de rangos de referencia ──────────────────────────
//
// A partir de la refactorización (migración 061), el picker usa
// base_price_cents como precio/kg y no necesita una variante por cada
// peso posible. Los rangos aquí definen solo las variantes de REFERENCIA
// visibles como chips rápidos (máx. 6 se muestran en UI).
//
// La UI ya no tiene límite de máximo — el stepper incrementa sin tope.
// NO generar cientos de variantes para representar cantidades.

/**
 * Variantes de referencia para mariscos empacados:
 * 0.5 → 6 kg en pasos de 0.5 kg (12 variantes — suficientes para 6 chips rápidos).
 */
function buildMariscoRange() {
  const steps = [];
  const names = [];
  for (let i = 1; i <= 12; i++) {
    const kg = i * 0.5;
    steps.push(kg);
    // Formato numérico con coma decimal (es-VE)
    const kgStr = Number.isInteger(kg) ? `${kg}` : `${kg.toString().replace('.', ',')}`;
    names.push(`${kgStr} kg (${i} paquete${i === 1 ? '' : 's'})`);
  }
  return { steps, names };
}

/**
 * Variantes de referencia para filetes empacados:
 * 1 → 6 kg en pasos de 1 kg (6 variantes — 6 chips rápidos).
 */
function buildFileteRange() {
  const steps = [];
  const names = [];
  for (let i = 1; i <= 6; i++) {
    steps.push(i);
    names.push(`${i} kg`);
  }
  return { steps, names };
}

/**
 * Genera nombres y pasos para pescados enteros o ruedas:
 * 1.0 → 20.0 kg en pasos de 0.5 kg (39 variantes total).
 * Sin "paquetes" — pescados no son empaque fijo.
 */
/**
 * Variantes de referencia para pescados enteros / ruedas:
 * 1 → 6 kg en pasos de 0.5 kg (11 variantes — 6 chips rápidos).
 * Sin "paquetes" — no son empaques de peso fijo.
 */
function buildPescadoRange() {
  const steps = [];
  const names = [];
  for (let i = 2; i <= 12; i++) {
    const kg = i * 0.5;
    steps.push(kg);
    const kgStr = Number.isInteger(kg) ? `${kg}` : `${kg.toString().replace('.', ',')}`;
    names.push(`${kgStr} kg`);
  }
  return { steps, names };
}

const { steps: MARISCO_STEPS, names: MARISCO_NAMES } = buildMariscoRange();
const { steps: FILETE_STEPS,  names: FILETE_NAMES  } = buildFileteRange();
const { steps: PESCADO_STEPS, names: PESCADO_NAMES } = buildPescadoRange();

log(`  Mariscos:  ${MARISCO_STEPS.length} variantes (0,5–6 kg, chips rápidos)`);
log(`  Filetes:   ${FILETE_STEPS.length} variantes (1–6 kg, chips rápidos)`);
log(`  Pescados:  ${PESCADO_STEPS.length} variantes (1–6 kg, chips rápidos)`);

// ── Productos con product_id conocido ─────────────────────────────

const MARISCOS_KNOWN = [
  { source_ref: 'TPE-003', product_id: '98ee03bc-8197-450e-aa64-e90427cfea3d', price_per_kg_usd: 11.00 },
  { source_ref: 'TPE-040', product_id: '0b0dcfe1-164d-4dc6-9fd9-be862b64ca9d', price_per_kg_usd: 15.00 },
  { source_ref: 'TPE-042', product_id: '5e5053cd-a07a-4ea1-92bb-370ef5dd2f07', price_per_kg_usd: 15.00 },
  { source_ref: 'TPE-047', product_id: 'c81a5a94-b2a6-4552-8246-08e59c701d9c', price_per_kg_usd: 15.00 },
];

const FILETES_KNOWN = [
  { source_ref: 'TPE-015', product_id: 'c3a732a2-c747-4137-8912-e6a4dd25e585', price_per_kg_usd: 7.00  },
  { source_ref: 'TPE-016', product_id: 'e3d2fe5c-3760-4b25-95e8-ac2287dd3431', price_per_kg_usd: 12.00 },
  { source_ref: 'TPE-023', product_id: '44dca48b-2533-400c-ad93-d5db93cccfb9', price_per_kg_usd: 7.00  },
  { source_ref: 'TPE-030', product_id: '2cc71c9a-8d22-40b3-a7c5-a73cfbc0041e', price_per_kg_usd: 7.00  },
];

// ── Nuevos productos — product_id obtenido desde catalog_import_refs ──

/** Resuelve product_id a partir de source_ref en catalog_import_refs */
async function resolveProductId(sourceRef) {
  const { data, error } = await svc
    .from('catalog_import_refs')
    .select('product_id')
    .eq('source_ref', sourceRef)
    .eq('restaurant_id', RESTAURANT_ID)
    .maybeSingle();
  if (error) {
    warn(`Error buscando ${sourceRef}: ${error.message}`);
    return null;
  }
  if (!data) {
    warn(`${sourceRef} no encontrado en catalog_import_refs`);
    return null;
  }
  return data.product_id;
}

/** Verifica que el producto existe en la tabla products */
async function productExists(productId) {
  const { data, error } = await svc
    .from('products')
    .select('id')
    .eq('id', productId)
    .eq('restaurant_id', RESTAURANT_ID)
    .maybeSingle();
  if (error || !data) return false;
  return true;
}

// Nuevos mariscos (0.5 → 20 kg, paso 0.5 kg)
const NUEVOS_MARISCOS_DEFS = [
  { source_ref: 'TPE-032', price_per_kg_usd: 8.50  }, // Arrechón
  { source_ref: 'TPE-008', price_per_kg_usd: 14.00 }, // Pulpo
  { source_ref: 'TPE-044', price_per_kg_usd: 4.00  }, // Guacuco con concha
  { source_ref: 'TPE-048', price_per_kg_usd: 13.00 }, // Calamar importado
];

// Nuevos pescados enteros (1.0 → 20.0 kg, paso 0.5 kg)
const NUEVOS_PESCADOS_DEFS = [
  { source_ref: 'TPE-001', price_per_kg_usd: 7.50 }, // Pargo de ración
  { source_ref: 'TPE-004', price_per_kg_usd: 6.50 }, // Sierra
  { source_ref: 'TPE-009', price_per_kg_usd: 5.00 }, // Dorado
  { source_ref: 'TPE-011', price_per_kg_usd: 5.70 }, // Cazón
  { source_ref: 'TPE-014', price_per_kg_usd: 5.50 }, // Carite
  { source_ref: 'TPE-019', price_per_kg_usd: 3.50 }, // Cojinua
  { source_ref: 'TPE-029', price_per_kg_usd: 6.00 }, // Atún Medregal
  { source_ref: 'TPE-036', price_per_kg_usd: 8.00 }, // Pargo grande
  { source_ref: 'TPE-043', price_per_kg_usd: 3.50 }, // Roncador
  { source_ref: 'TPE-049', price_per_kg_usd: 3.50 }, // Raya VIP
];

// Nuevas ruedas y medallones (1.0 → 20.0 kg, paso 0.5 kg)
const NUEVAS_RUEDAS_DEFS = [
  { source_ref: 'TPE-002', price_per_kg_usd: 8.00 }, // Ruedas de sierra
  { source_ref: 'TPE-005', price_per_kg_usd: 6.00 }, // Ruedas de palagar
  { source_ref: 'TPE-035', price_per_kg_usd: 7.00 }, // Ruedas de carite
  { source_ref: 'TPE-050', price_per_kg_usd: 6.00 }, // Ruedas de dorado
  { source_ref: 'TPE-046', price_per_kg_usd: 8.00 }, // Churrasco de dorado
];

function buildVariants(steps, names, pricePerKgUsd) {
  return steps.map((kg, i) => ({
    name:        names[i],
    price_cents: Math.round(pricePerKgUsd * kg * 100),
    position:    i + 1,
  }));
}

// ── 3. Insertar variantes (idempotente) ───────────────────────────
step('3. Insertando variantes de peso');

let totalInserted = 0;
let totalSkipped  = 0;
let totalErrors   = 0;

async function upsertVariants(product, variants) {
  // Leer variantes existentes para este producto
  const { data: existing, error: selErr } = await svc
    .from('product_variants')
    .select('id, name, price_cents, position')
    .eq('product_id', product.product_id)
    .order('position');

  if (selErr) throw new Error(`Error leyendo variantes de ${product.source_ref}: ${selErr.message}`);

  const existingNames = new Set((existing ?? []).map(v => v.name));

  const toInsert = variants
    .filter(v => !existingNames.has(v.name))
    .map(v => ({ ...v, product_id: product.product_id, restaurant_id: RESTAURANT_ID }));

  const skippedCount = variants.length - toInsert.length;

  log(`\n  ${product.source_ref} (${product.product_id})`);
  log(`    Precio/kg: $${product.price_per_kg_usd.toFixed(2)}`);
  log(`    Total esperadas: ${variants.length}  Existentes: ${existing?.length ?? 0}  A insertar: ${toInsert.length}  Omitidas: ${skippedCount}`);

  if (toInsert.length === 0) {
    skip(`${product.source_ref}: todas las variantes ya existen`);
    totalSkipped += variants.length;
    return;
  }

  if (DRY_RUN) {
    // Mostrar solo primeras 3 y últimas 1 para no saturar la salida
    const preview = toInsert.slice(0, 3);
    for (const v of preview) {
      log(`    + ${v.name}  → $${(v.price_cents / 100).toFixed(2)}`);
    }
    if (toInsert.length > 3) {
      log(`    … y ${toInsert.length - 3} más`);
    }
    dry(`INSERT ${toInsert.length} variantes para product_id=${product.product_id}`);
    totalInserted += toInsert.length;
    totalSkipped  += skippedCount;
    return;
  }

  // Insertar en lotes de 50 para evitar límites de payload
  const BATCH = 50;
  let inserted = 0;
  for (let i = 0; i < toInsert.length; i += BATCH) {
    const batch = toInsert.slice(i, i + BATCH);
    const { error: insErr } = await svc.from('product_variants').insert(batch);
    if (insErr) throw new Error(`Error insertando variantes de ${product.source_ref} (lote ${i}): ${insErr.message}`);
    inserted += batch.length;
  }

  ok(`${product.source_ref}: ${inserted} variantes insertadas`);
  totalInserted += inserted;
  totalSkipped  += skippedCount;
}

// ── 3a. Mariscos conocidos (rango completo 0.5–20 kg) ─────────────
log('\n  Mariscos empacados conocidos (pasos 500 g, 0,5–20 kg):');
for (const p of MARISCOS_KNOWN) {
  const variants = buildVariants(MARISCO_STEPS, MARISCO_NAMES, p.price_per_kg_usd);
  await upsertVariants(p, variants);
}

// ── 3b. Filetes conocidos (rango completo 1–20 kg) ────────────────
log('\n  Filetes empacados conocidos (pasos 1 kg, 1–20 kg):');
for (const p of FILETES_KNOWN) {
  const variants = buildVariants(FILETE_STEPS, FILETE_NAMES, p.price_per_kg_usd);
  await upsertVariants(p, variants);
}

// ── 3c. Nuevos mariscos (resolver IDs desde catalog_import_refs) ──
log('\n  Nuevos mariscos (pasos 500 g, 0,5–20 kg):');
for (const def of NUEVOS_MARISCOS_DEFS) {
  if (DRY_RUN) {
    log(`\n  ${def.source_ref}`);
    dry(`Buscaría product_id en catalog_import_refs para ${def.source_ref}`);
    dry(`INSERT ${MARISCO_STEPS.length} variantes para ${def.source_ref}`);
    totalInserted += MARISCO_STEPS.length;
    continue;
  }
  const productId = await resolveProductId(def.source_ref);
  if (!productId) { totalErrors++; continue; }
  const exists = await productExists(productId);
  if (!exists) {
    warn(`${def.source_ref}: product_id=${productId} no existe en products — omitiendo`);
    totalErrors++;
    continue;
  }
  const variants = buildVariants(MARISCO_STEPS, MARISCO_NAMES, def.price_per_kg_usd);
  await upsertVariants({ ...def, product_id: productId }, variants);
}

// ── 3d. Nuevos pescados enteros (resolver IDs desde catalog_import_refs) ──
log('\n  Nuevos pescados enteros (pasos 500 g, 1–20 kg):');
for (const def of NUEVOS_PESCADOS_DEFS) {
  if (DRY_RUN) {
    log(`\n  ${def.source_ref}`);
    dry(`Buscaría product_id en catalog_import_refs para ${def.source_ref}`);
    dry(`INSERT ${PESCADO_STEPS.length} variantes para ${def.source_ref}`);
    totalInserted += PESCADO_STEPS.length;
    continue;
  }
  const productId = await resolveProductId(def.source_ref);
  if (!productId) { totalErrors++; continue; }
  const exists = await productExists(productId);
  if (!exists) {
    warn(`${def.source_ref}: product_id=${productId} no existe en products — omitiendo`);
    totalErrors++;
    continue;
  }
  const variants = buildVariants(PESCADO_STEPS, PESCADO_NAMES, def.price_per_kg_usd);
  await upsertVariants({ ...def, product_id: productId }, variants);
}

// ── 3e. Nuevas ruedas y medallones (igual a pescados) ─────────────
log('\n  Nuevas ruedas y medallones (pasos 500 g, 1–20 kg):');
for (const def of NUEVAS_RUEDAS_DEFS) {
  if (DRY_RUN) {
    log(`\n  ${def.source_ref}`);
    dry(`Buscaría product_id en catalog_import_refs para ${def.source_ref}`);
    dry(`INSERT ${PESCADO_STEPS.length} variantes para ${def.source_ref}`);
    totalInserted += PESCADO_STEPS.length;
    continue;
  }
  const productId = await resolveProductId(def.source_ref);
  if (!productId) { totalErrors++; continue; }
  const exists = await productExists(productId);
  if (!exists) {
    warn(`${def.source_ref}: product_id=${productId} no existe en products — omitiendo`);
    totalErrors++;
    continue;
  }
  const variants = buildVariants(PESCADO_STEPS, PESCADO_NAMES, def.price_per_kg_usd);
  await upsertVariants({ ...def, product_id: productId }, variants);
}

// ── Resumen ───────────────────────────────────────────────────────
step('Resumen');
log(`  Variantes insertadas : ${totalInserted}`);
log(`  Variantes omitidas   : ${totalSkipped} (ya existían)`);
if (totalErrors > 0) {
  log(`  Productos con error  : ${totalErrors} (revisar advertencias arriba)`);
}
log(`  Modo: ${DRY_RUN ? 'DRY RUN — sin cambios reales' : 'REAL — cambios aplicados'}`);

if (DRY_RUN) {
  log('\nEjecuta con --run para aplicar los cambios reales.\n');
} else {
  log(`\n${totalErrors > 0 ? '⚠️  Completado con errores — revisar advertencias.' : '✅ Configuración completada.'}\n`);
}
