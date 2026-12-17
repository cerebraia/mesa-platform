/**
 * apply-lovense-precios.mjs
 *
 * Aplica precios desde datos/precios-pendientes.json a los productos LOVENSE.
 * Solo actualiza productos cuyo precio_usd no sea null en la plantilla.
 * Nunca convierte null en 0 ni publica automáticamente.
 *
 * Uso:
 *   node --env-file=.env.local scripts/apply-lovense-precios.mjs --dry-run
 *   node --env-file=.env.local scripts/apply-lovense-precios.mjs --run
 */
import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DRY_RUN   = !process.argv.includes('--run');

const svc = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { autoRefreshToken: false, persistSession: false } });

const RID    = '3f0c8f8c-c761-4c8e-ac81-9dd71a7aa6de';
const PKG    = join(__dirname, '..', 'catalogos', 'sexsiteccs-integracion', 'Sexsite_LOVENSE');
const data   = JSON.parse(readFileSync(join(PKG, 'datos', 'precios-pendientes.json'), 'utf-8'));

const log  = m => process.stdout.write(m + '\n');
const ok   = m => log(`  ✅ ${m}`);
const warn = m => log(`  ⚠️  ${m}`);
const skip = m => log(`  ⏭  ${m}`);
const dry  = m => log(`  [DRY] ${m}`);

log(DRY_RUN ? '\nModo: DRY RUN\n' : '\nModo: REAL\n');

let updated = 0, skipped = 0, errors = 0;

// Flatten all items
const allItems = [...data.equipos, ...data.accesorios];

for (const item of allItems) {
  const { sku } = item;

  // Find product by SKU in description
  const { data: prod } = await svc.from('products')
    .select('id,name,base_price_cents,is_published')
    .eq('restaurant_id', RID)
    .ilike('description', `%[Referencia interna: ${sku}]%`)
    .is('deleted_at', null).maybeSingle();

  if (!prod) { warn(`${sku}: producto no encontrado`); errors++; continue; }

  // Handle Hush 2 variants separately
  if (sku === 'SEX-LOV-009' && item.variantes) {
    const { data: vars } = await svc.from('product_variants')
      .select('id,name,price_cents,position').eq('product_id', prod.id).order('position');

    // Update base price if provided
    if (item.precio_usd_base != null) {
      const cents = Math.round(item.precio_usd_base * 100);
      if (DRY_RUN) dry(`${sku} Hush 2 base: $${item.precio_usd_base}`);
      else {
        await svc.from('products').update({ base_price_cents: cents }).eq('id', prod.id);
        ok(`${sku} Hush 2 base: $${item.precio_usd_base}`);
      }
      updated++;
    }

    for (const vDef of item.variantes) {
      if (vDef.precio_usd == null) { skip(`${sku} ${vDef.talla}: precio vacío`); continue; }
      const v = vars?.find(vr => vr.name.startsWith(vDef.talla + ' — '));
      if (!v) { warn(`${sku} ${vDef.talla}: variante no encontrada`); errors++; continue; }
      const cents = Math.round(vDef.precio_usd * 100);
      if (DRY_RUN) { dry(`${sku} ${vDef.talla}: $${vDef.precio_usd}`); updated++; continue; }
      const { error } = await svc.from('product_variants').update({ price_cents: cents }).eq('id', v.id);
      if (error) { warn(`${sku} ${vDef.talla}: ${error.message}`); errors++; }
      else { ok(`${sku} ${vDef.talla} (${v.name}): $${vDef.precio_usd}`); updated++; }
    }
    continue;
  }

  // Simple product
  if (item.precio_usd == null) { skip(`${sku} "${prod.name}": precio vacío`); skipped++; continue; }

  const cents = Math.round(item.precio_usd * 100);
  if (DRY_RUN) { dry(`${sku} "${prod.name}": $${item.precio_usd}`); updated++; continue; }

  const { error } = await svc.from('products').update({ base_price_cents: cents }).eq('id', prod.id);
  if (error) { warn(`${sku}: ${error.message}`); errors++; }
  else { ok(`${sku} "${prod.name}": $${item.precio_usd}`); updated++; }
}

log(`\n${'─'.repeat(50)}`);
log(`  Actualizados: ${updated}`);
log(`  Vacíos (null): ${skipped}`);
log(`  Errores: ${errors}`);
log(DRY_RUN ? '\n  Ejecuta con --run para aplicar.' : '');
log('\n  NOTA: Los productos siguen en borrador. Publicar requiere acción explícita.');
