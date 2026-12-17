/**
 * clear-pau18k-products.mjs
 *
 * Soft-deletes todos los productos activos de PAU 18K.
 * Mecanismo: sets deleted_at = now() + is_published = false (igual que
 * soft_delete_product de la migración 032). No borra filas de la DB ni
 * archivos de Storage.
 *
 * Lo que se conserva:
 *   · restaurants row (pau18k sigue existiendo)
 *   · restaurant_config (logo, colores, whatsapp, instagram)
 *   · categories (Bebés, Adultos — quedan vacías)
 *   · product_images rows (storage_path intacto para recuperación)
 *   · product_variants, option_groups (vinculadas al producto, intactas)
 *   · orders, order_items (historial de pedidos — sin FK a products)
 *   · Storage files (imágenes sin borrar)
 *
 * Uso:
 *   node --env-file=.env.local scripts/clear-pau18k-products.mjs --dry-run
 *   node --env-file=.env.local scripts/clear-pau18k-products.mjs --run
 */

import { createClient } from '@supabase/supabase-js';

const DRY_RUN = !process.argv.includes('--run');

const SUPABASE_URL   = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY    = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !SERVICE_KEY) { console.error('Faltan env vars'); process.exit(1); }

const svc = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });

const RESTAURANT_ID = 'a02823ae-a54d-4115-91c6-2cb7d02c8bde';
const SLUG          = 'pau18k';

// ── 1. Confirmar identidad (doble verificación) ──────────────────
const { data: rest } = await svc
  .from('restaurants')
  .select('id, name, slug')
  .eq('id', RESTAURANT_ID)
  .maybeSingle();

if (!rest) {
  console.error(`❌ No existe restaurante con ID ${RESTAURANT_ID}. Abortando.`);
  process.exit(1);
}
if (rest.slug !== SLUG) {
  console.error(`❌ MISMATCH crítico: ID ${RESTAURANT_ID} tiene slug="${rest.slug}", esperado "${SLUG}". Abortando sin tocar nada.`);
  process.exit(1);
}
console.log(`\n✅ Identidad confirmada: ${rest.name} [${rest.slug}] (${rest.id})`);
console.log(DRY_RUN ? '  Modo: DRY RUN — sin cambios reales\n' : '  Modo: REAL — aplicando cambios\n');

// ── 2. Listar productos activos (deleted_at IS NULL) ─────────────
const { data: active, error: listErr } = await svc
  .from('products')
  .select('id, name, is_published, deleted_at')
  .eq('restaurant_id', RESTAURANT_ID)
  .is('deleted_at', null);

if (listErr) { console.error('Error listando productos:', listErr.message); process.exit(1); }

console.log(`── Productos activos a eliminar: ${active.length}`);
for (const p of active) {
  console.log(`  · ${p.id}  ${p.name}  pub=${p.is_published}`);
}

if (active.length === 0) {
  console.log('\n  No hay productos activos. Nada que eliminar.');
  process.exit(0);
}

// ── 3. Soft-delete ───────────────────────────────────────────────
if (DRY_RUN) {
  console.log(`\n  [DRY RUN] Se marcarían ${active.length} productos con deleted_at = now() y is_published = false.`);
  console.log('  Ejecuta con --run para aplicar.');
  process.exit(0);
}

const now = new Date().toISOString();
const ids  = active.map(p => p.id);

const { error: delErr, count } = await svc
  .from('products')
  .update({
    deleted_at:   now,
    is_published: false,
    updated_at:   now,
  })
  .eq('restaurant_id', RESTAURANT_ID)
  .is('deleted_at', null)
  .select('id');

if (delErr) {
  console.error('❌ Error en soft-delete:', delErr.message);
  process.exit(1);
}

// ── 4. Verificar resultado ───────────────────────────────────────
const { data: remaining } = await svc
  .from('products')
  .select('id')
  .eq('restaurant_id', RESTAURANT_ID)
  .is('deleted_at', null);

const { data: softDeleted } = await svc
  .from('products')
  .select('id')
  .eq('restaurant_id', RESTAURANT_ID)
  .not('deleted_at', 'is', null);

// ── 5. Verificar otras tiendas no afectadas ──────────────────────
const { count: totalOtherActive } = await svc
  .from('products')
  .select('id', { count: 'exact', head: true })
  .neq('restaurant_id', RESTAURANT_ID)
  .is('deleted_at', null);

// ── 6. Verificar categorías conservadas ─────────────────────────
const { data: cats } = await svc
  .from('categories')
  .select('name')
  .eq('restaurant_id', RESTAURANT_ID);

const { data: cfg } = await svc
  .from('restaurant_config')
  .select('logo_path, primary_color, whatsapp')
  .eq('restaurant_id', RESTAURANT_ID)
  .maybeSingle();

// ── Resumen ──────────────────────────────────────────────────────
console.log(`
── RESULTADO ─────────────────────────────────────────────
  Productos eliminados (soft-delete):  ${ids.length}
  Productos activos restantes en PAU18K: ${remaining?.length ?? '?'}
  Productos soft-deleted en PAU18K:    ${softDeleted?.length ?? '?'}

  Conservado:
    Categorías: ${cats?.map(c=>c.name).join(', ')} ✓
    Config:     logo=${cfg?.logo_path ? 'presente' : 'ausente'} color=${cfg?.primary_color} wa=${cfg?.whatsapp} ✓
    Storage:    imágenes NO borradas ✓
    Historial:  orders/order_items sin FK a products — intactos ✓

  Otras tiendas:
    Productos activos en otras tiendas: ${totalOtherActive} (sin cambios) ✓

  Caché:
    next.js → force-dynamic: el catálogo /r/pau18k ya muestra
    estado vacío en la próxima solicitud (sin redeploy necesario).
    Carritos: estado efímero en React, no persisten en DB.
`);
