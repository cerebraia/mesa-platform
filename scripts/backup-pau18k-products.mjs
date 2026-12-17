/**
 * backup-pau18k-products.mjs
 *
 * Genera un respaldo JSON completo de todos los productos de PAU 18K
 * (publicados y borradores, incluidos los soft-deleted existentes).
 * El archivo se guarda en catalogos/PAU18K_completo/backups/
 * con timestamp para no sobrescribir respaldos anteriores.
 *
 * Restauración manual:
 *   1. Leer el JSON de respaldo.
 *   2. Para cada producto: INSERT into products con los campos guardados,
 *      asegurando deleted_at = NULL y el restaurant_id correcto.
 *   3. Para cada product_image: INSERT con storage_path tal cual (el archivo
 *      sigue en Storage ya que esta tarea NO borra imágenes).
 *   4. Para cada product_variant: INSERT vinculando al nuevo product_id.
 *   5. Para cada option_group y options: INSERT en ese orden (groups antes de options).
 *
 * Uso:
 *   node --env-file=.env.local scripts/backup-pau18k-products.mjs
 */

import { createClient } from '@supabase/supabase-js';
import { writeFileSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !SERVICE_KEY) { console.error('Faltan env vars'); process.exit(1); }

const svc  = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
const SLUG = 'pau18k';
const RESTAURANT_ID = 'a02823ae-a54d-4115-91c6-2cb7d02c8bde';

// ── 1. Confirmar identidad ───────────────────────────────────────
const { data: rest } = await svc
  .from('restaurants')
  .select('id, name, slug, status')
  .eq('id', RESTAURANT_ID)
  .maybeSingle();

if (!rest) {
  console.error(`❌ No se encontró ningún restaurante con ID ${RESTAURANT_ID}`);
  process.exit(1);
}
if (rest.slug !== SLUG) {
  console.error(`❌ MISMATCH: ID ${RESTAURANT_ID} pertenece a slug="${rest.slug}", esperado "${SLUG}". Abortando.`);
  process.exit(1);
}
console.log(`✅ Identidad confirmada: ${rest.name} (${rest.id}) [${rest.slug}]`);

// ── 2. Cargar datos completos ────────────────────────────────────
const { data: products, error: prodErr } = await svc
  .from('products')
  .select('*')
  .eq('restaurant_id', RESTAURANT_ID)
  .order('position');

if (prodErr) { console.error('Error cargando productos:', prodErr.message); process.exit(1); }

const productIds = products.map(p => p.id);

const [
  { data: images },
  { data: variants },
  { data: optionGroups },
  { data: options },
  { data: categories },
] = await Promise.all([
  svc.from('product_images').select('*').in('product_id', productIds).order('position'),
  svc.from('product_variants').select('*').in('product_id', productIds).order('position'),
  svc.from('option_groups').select('*').in('product_id', productIds).order('position'),
  svc.from('options').select('*').eq('restaurant_id', RESTAURANT_ID).order('position'),
  svc.from('categories').select('*').eq('restaurant_id', RESTAURANT_ID).order('position'),
]);

// ── 3. Construir objeto de respaldo ─────────────────────────────
const backup = {
  _meta: {
    created_at:    new Date().toISOString(),
    restaurant_id: RESTAURANT_ID,
    slug:          SLUG,
    restaurant_name: rest.name,
    product_count: products.length,
    note: 'Respaldo pre-limpieza. Las imágenes permanecen en Storage. Ver instrucciones de restauración en el encabezado del script.',
  },
  categories,
  products: products.map(p => ({
    ...p,
    _images:  (images  ?? []).filter(i => i.product_id === p.id),
    _variants:(variants?? []).filter(v => v.product_id === p.id),
    _option_groups: (optionGroups ?? [])
      .filter(g => g.product_id === p.id)
      .map(g => ({
        ...g,
        _options: (options ?? []).filter(o => o.option_group_id === g.id),
      })),
  })),
};

// ── 4. Escribir archivo ──────────────────────────────────────────
const backupDir = join(__dirname, '..', 'catalogos', 'PAU18K_completo', 'backups');
mkdirSync(backupDir, { recursive: true });

const ts       = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const filename = `pau18k-backup-${ts}.json`;
const filepath = join(backupDir, filename);

writeFileSync(filepath, JSON.stringify(backup, null, 2), 'utf-8');

// ── 5. Resumen ───────────────────────────────────────────────────
console.log(`\n── RESPALDO COMPLETADO ──────────────────────────────────`);
console.log(`  Archivo:    catalogos/PAU18K_completo/backups/${filename}`);
console.log(`  Productos:  ${products.length} (publicados + borradores + soft-deleted previos)`);
console.log(`  Imágenes:   ${images?.length ?? 0} registros en product_images`);
console.log(`  Variantes:  ${variants?.length ?? 0}`);
console.log(`  Categorías: ${categories?.length ?? 0} (${categories?.map(c=>c.name).join(', ')})`);
console.log(`\n  IDs de productos respaldados:`);
for (const p of products) {
  const imgCount = (images ?? []).filter(i => i.product_id === p.id).length;
  const deleted  = p.deleted_at ? ' [ya soft-deleted]' : '';
  console.log(`    ${p.id}  ${p.name}${deleted}  imgs:${imgCount}`);
}
console.log(`\n  Restauración: ver encabezado del script backup-pau18k-products.mjs`);
