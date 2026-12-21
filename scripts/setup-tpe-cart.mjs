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

// Mariscos empacados: pasos de 500 g, hasta 6 kg (sin límite comercial autorizado)
const MARISCO_KG_STEPS = [0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5, 5.0, 5.5, 6.0];
const MARISCO_NAMES = [
  '0,5 kg (1 paquete)',
  '1 kg (2 paquetes)',
  '1,5 kg (3 paquetes)',
  '2 kg (4 paquetes)',
  '2,5 kg (5 paquetes)',
  '3 kg (6 paquetes)',
  '3,5 kg (7 paquetes)',
  '4 kg (8 paquetes)',
  '4,5 kg (9 paquetes)',
  '5 kg (10 paquetes)',
  '5,5 kg (11 paquetes)',
  '6 kg (12 paquetes)',
];

// Filetes empacados: pasos de 1 kg, hasta 10 kg
const FILETE_KG_STEPS = [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 9.0, 10.0];
const FILETE_NAMES    = ['1 kg', '2 kg', '3 kg', '4 kg', '5 kg', '6 kg', '7 kg', '8 kg', '9 kg', '10 kg'];

const MARISCOS = [
  { source_ref: 'TPE-003', product_id: '98ee03bc-8197-450e-aa64-e90427cfea3d', price_per_kg_usd: 11.00 },
  { source_ref: 'TPE-040', product_id: '0b0dcfe1-164d-4dc6-9fd9-be862b64ca9d', price_per_kg_usd: 15.00 },
  { source_ref: 'TPE-042', product_id: '5e5053cd-a07a-4ea1-92bb-370ef5dd2f07', price_per_kg_usd: 15.00 },
  { source_ref: 'TPE-047', product_id: 'c81a5a94-b2a6-4552-8246-08e59c701d9c', price_per_kg_usd: 15.00 },
];

const FILETES = [
  { source_ref: 'TPE-015', product_id: 'c3a732a2-c747-4137-8912-e6a4dd25e585', price_per_kg_usd: 7.00  },
  { source_ref: 'TPE-016', product_id: 'e3d2fe5c-3760-4b25-95e8-ac2287dd3431', price_per_kg_usd: 12.00 },
  { source_ref: 'TPE-023', product_id: '44dca48b-2533-400c-ad93-d5db93cccfb9', price_per_kg_usd: 7.00  },
  { source_ref: 'TPE-030', product_id: '2cc71c9a-8d22-40b3-a7c5-a73cfbc0041e', price_per_kg_usd: 7.00  },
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
  log(`    Existentes: ${existing?.length ?? 0}  A insertar: ${toInsert.length}  Omitidas: ${skippedCount}`);

  if (toInsert.length === 0) {
    skip(`${product.source_ref}: todas las variantes ya existen`);
    totalSkipped += variants.length;
    return;
  }

  for (const v of toInsert) {
    log(`    + ${v.name}  → $${(v.price_cents / 100).toFixed(2)}`);
  }

  if (DRY_RUN) {
    dry(`INSERT ${toInsert.length} variantes para product_id=${product.product_id}`);
    totalInserted += toInsert.length;
    totalSkipped  += skippedCount;
    return;
  }

  const { error: insErr } = await svc
    .from('product_variants')
    .insert(toInsert);

  if (insErr) throw new Error(`Error insertando variantes de ${product.source_ref}: ${insErr.message}`);

  ok(`${product.source_ref}: ${toInsert.length} variantes insertadas`);
  totalInserted += toInsert.length;
  totalSkipped  += skippedCount;
}

log('\n  Mariscos empacados (pasos 500 g):');
for (const p of MARISCOS) {
  const variants = buildVariants(MARISCO_KG_STEPS, MARISCO_NAMES, p.price_per_kg_usd);
  await upsertVariants(p, variants);
}

log('\n  Filetes empacados (pasos 1 kg):');
for (const p of FILETES) {
  const variants = buildVariants(FILETE_KG_STEPS, FILETE_NAMES, p.price_per_kg_usd);
  await upsertVariants(p, variants);
}

// ── Resumen ───────────────────────────────────────────────────────
step('Resumen');
log(`  Variantes insertadas : ${totalInserted}`);
log(`  Variantes omitidas   : ${totalSkipped} (ya existían)`);
log(`  Modo: ${DRY_RUN ? 'DRY RUN — sin cambios reales' : 'REAL — cambios aplicados'}`);

if (DRY_RUN) {
  log('\nEjecuta con --run para aplicar los cambios reales.\n');
} else {
  log('\n✅ Configuración completada.\n');
}
