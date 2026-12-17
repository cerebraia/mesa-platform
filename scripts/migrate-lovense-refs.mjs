/**
 * migrate-lovense-refs.mjs
 *
 * 1. Lee todos los productos LOVENSE de Sexsite que tienen el marcador
 *    "[Referencia interna: SEX-LOV-XXX]" en su descripción.
 * 2. Inserta la referencia en catalog_import_refs (idempotente via ON CONFLICT DO NOTHING).
 * 3. Elimina el marcador de la descripción para que el cliente no lo vea.
 *
 * Uso:
 *   node --env-file=.env.local scripts/migrate-lovense-refs.mjs --dry-run
 *   node --env-file=.env.local scripts/migrate-lovense-refs.mjs --run
 */
import { createClient } from '@supabase/supabase-js';

const DRY_RUN = !process.argv.includes('--run');
const svc = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { autoRefreshToken: false, persistSession: false } });

const RID = '3f0c8f8c-c761-4c8e-ac81-9dd71a7aa6de';
const BATCH_KEY = 'lovense-2026-12';

console.log(DRY_RUN ? '\nModo: DRY RUN\n' : '\nModo: REAL\n');

// 1. Find all products with the embedded SKU marker
const { data: prods } = await svc.from('products')
  .select('id, name, description')
  .eq('restaurant_id', RID)
  .is('deleted_at', null)
  .ilike('description', '%[Referencia interna: SEX-LOV-%');

console.log(`Productos con marcador en descripción: ${prods?.length ?? 0}\n`);

let migrated = 0, alreadyDone = 0, errors = 0;

for (const prod of prods ?? []) {
  const match = prod.description?.match(/\[Referencia interna: (SEX-LOV-\d+)\]/);
  if (!match) continue;
  const sourceRef = match[1];

  // 2. Check if already in catalog_import_refs
  const { data: existing } = await svc.from('catalog_import_refs')
    .select('id').eq('restaurant_id', RID).eq('source_ref', sourceRef).maybeSingle();

  if (existing) {
    console.log(`  ⏭  ${sourceRef} "${prod.name}" — ya en catalog_import_refs`);
    alreadyDone++;
  } else {
    if (DRY_RUN) {
      console.log(`  [DRY] Insertaría ref: ${sourceRef} → product ${prod.id.slice(0,8)}`);
    } else {
      const { error: refErr } = await svc.from('catalog_import_refs').insert({
        restaurant_id: RID,
        product_id:    prod.id,
        source_ref:    sourceRef,
        batch_key:     BATCH_KEY,
      });
      if (refErr && !refErr.message.includes('duplicate')) {
        console.log(`  ❌ ${sourceRef}: ${refErr.message}`); errors++; continue;
      }
    }
    migrated++;
    console.log(`  ✅ ${sourceRef} "${prod.name}" → ref registrada`);
  }

  // 3. Clean marker from description
  const cleanDesc = prod.description
    ?.replace(/\n\n\[Referencia interna: SEX-LOV-\d+\]/, '')
    ?.replace(/\[Referencia interna: SEX-LOV-\d+\]/, '')
    ?.trim() ?? '';

  if (DRY_RUN) {
    console.log(`  [DRY] Limpiaría descripción (últimos 80 chars): …${cleanDesc.slice(-80)}`);
  } else {
    const { error: descErr } = await svc.from('products')
      .update({ description: cleanDesc })
      .eq('id', prod.id);
    if (descErr) console.log(`  ⚠️  Error limpiando descripción: ${descErr.message}`);
  }
}

console.log(`
${'─'.repeat(50)}
  Migrados al registro: ${migrated}
  Ya en tabla:          ${alreadyDone}
  Errores:              ${errors}
`);
if (DRY_RUN) console.log('  Ejecuta con --run para aplicar.');
