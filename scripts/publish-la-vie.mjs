/**
 * publish-la-vie.mjs — Publica los tres productos de La Vie.
 *
 * Idempotente: re-ejecutar no cambia estado de lo ya publicado.
 *
 * Precondición: seed-la-vie.mjs --run ya aplicado.
 * Los productos quedan is_published=true, is_available=true.
 * orders_enabled permanece false (consulta por WhatsApp; compra se activa
 * tras confirmar presentaciones con La Vie).
 *
 * Uso:
 *   node --env-file=.env.local scripts/publish-la-vie.mjs --dry-run
 *   node --env-file=.env.local scripts/publish-la-vie.mjs --run
 */
import { createClient } from '@supabase/supabase-js';

const DRY_RUN = !process.argv.includes('--run');

const URL_SB  = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SVC_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL_SB || !SVC_KEY) { console.error('Faltan vars de entorno'); process.exit(1); }

const svc = createClient(URL_SB, SVC_KEY, { auth: { autoRefreshToken: false, persistSession: false } });

const RESTAURANT_ID = '7166408b-7663-4eba-a1ab-dbd19b745bd8';
const PRODUCT_REFS  = ['LAV-001', 'LAV-002', 'LAV-003'];

const log  = m => process.stdout.write(m + '\n');
const ok   = m => log(`  ✅ ${m}`);
const skip = m => log(`  ⏭  ${m}`);
const dry  = m => log(`  [DRY] ${m}`);

log(DRY_RUN ? '\n[DRY RUN]\n' : '\n[REAL]\n');

// Obtener IDs desde catalog_import_refs
const { data: refs, error: refErr } = await svc
  .from('catalog_import_refs')
  .select('source_ref, product_id')
  .eq('restaurant_id', RESTAURANT_ID)
  .in('source_ref', PRODUCT_REFS);

if (refErr) { log(`❌ ${refErr.message}`); process.exit(1); }
if (!refs?.length) { log('❌ No se encontraron productos en catalog_import_refs. Ejecutar seed-la-vie.mjs primero.'); process.exit(1); }

for (const { source_ref, product_id } of refs) {
  const { data: p } = await svc
    .from('products')
    .select('name, is_published, is_available')
    .eq('id', product_id)
    .single();

  if (!p) { log(`❌ Producto ${source_ref} no encontrado`); continue; }

  if (p.is_published && p.is_available) {
    skip(`${source_ref} "${p.name.slice(0, 40)}" — ya publicado`);
    continue;
  }

  if (DRY_RUN) {
    dry(`Publicaría ${source_ref} "${p.name.slice(0, 40)}"`);
    continue;
  }

  const { error } = await svc
    .from('products')
    .update({ is_published: true, is_available: true })
    .eq('id', product_id)
    .eq('restaurant_id', RESTAURANT_ID);

  if (error) log(`❌ ${source_ref}: ${error.message}`);
  else ok(`${source_ref} "${p.name.slice(0, 40)}" publicado`);
}

if (!DRY_RUN) {
  log('\nCatálogo público: orders_enabled=false (solo consulta por WhatsApp).');
  log('Para activar compras: actualizar orders_enabled=true en restaurant_config tras confirmar presentaciones.\n');
}
