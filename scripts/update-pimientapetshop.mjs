/**
 * update-pimientapetshop.mjs
 *
 * Idempotente. Dos operaciones:
 *  A) Re-sube las 8 imágenes corregidas (bleed eliminado) reemplazando las anteriores.
 *  B) Añade grupo de opciones "Color" a los 4 productos con múltiples colores.
 *
 * Uso:
 *   node --env-file=.env.local scripts/update-pimientapetshop.mjs --dry-run
 *   node --env-file=.env.local scripts/update-pimientapetshop.mjs
 */

import { createClient }          from '@supabase/supabase-js';
import { readFileSync, existsSync } from 'fs';
import { join, dirname }         from 'path';
import { fileURLToPath }         from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname  = dirname(__filename);
const DRY_RUN    = process.argv.includes('--dry-run');

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !SERVICE_KEY) { console.error('Faltan env vars'); process.exit(1); }

const svc  = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
const SLUG = 'pimientapetshop';
const CATALOG = join(__dirname, '..', 'catalogos', 'pimientapetshop');
const IMG_DIR = join(CATALOG, 'productos');

const log  = m => process.stdout.write(m + '\n');
const ok   = m => log(`  ✅ ${m}`);
const warn = m => log(`  ⚠️  ${m}`);
const skip = m => log(`  ⏭  ${m}`);
const dry  = m => log(`  [DRY] ${m}`);
const step = m => log(`\n── ${m}`);

// ── Imágenes a re-subir (bleed corregido) ────────────────────────────────────
// file: filename en disco
// altText: texto alt
// productName: nombre exacto en BD para localizar product_id
// position: posición en galería (para identificar la imagen a reemplazar)
const FIXED_IMAGES = [
  { productName: 'Pechera Roxi',  file: 'menta.jpg',        alt: 'Pechera Roxi menta',        pos: 1, dir: '01-pechera-roxi' },
  { productName: 'Pechera Roxi',  file: 'beige.jpg',        alt: 'Pechera Roxi beige',        pos: 2, dir: '01-pechera-roxi' },
  { productName: 'Pechera Roxi',  file: 'azul.jpg',         alt: 'Pechera Roxi azul',         pos: 4, dir: '01-pechera-roxi' },
  { productName: 'Pechera Roxi',  file: 'negro.jpg',        alt: 'Pechera Roxi negro',        pos: 5, dir: '01-pechera-roxi' },
  { productName: 'Combo pechera + correa Roxi', file: 'beige.jpg', alt: 'Combo Roxi beige', pos: 1, dir: '02-combo-roxi' },
  { productName: 'Combo pechera + correa Roxi', file: 'negro.jpg', alt: 'Combo Roxi negro', pos: 2, dir: '02-combo-roxi' },
];

// ── Grupos de opciones de color por producto ─────────────────────────────────
const COLOR_GROUPS = [
  {
    productName: 'Pechera Roxi',
    colors: ['Rosado', 'Menta', 'Beige', 'Morado', 'Azul', 'Negro'],
  },
  {
    productName: 'Combo pechera + correa Roxi',
    colors: ['Rosado', 'Beige', 'Negro', 'Morado'],
  },
  {
    productName: 'Pechera táctica',
    colors: ['Rosado', 'Beige', 'Verde militar', 'Gris', 'Negro', 'Morado'],
  },
  {
    productName: 'Combo pechera táctica + correa paseadora',
    colors: ['Rosado', 'Beige', 'Negro', 'Morado'],
  },
  // PIM-05 (collar azul) solo tiene un color → no se añade grupo
];

// ── Helpers ───────────────────────────────────────────────────────────────────

async function getRestaurantId() {
  const { data, error } = await svc.from('restaurants').select('id').eq('slug', SLUG).maybeSingle();
  if (error || !data) { log(`❌ Restaurante ${SLUG} no encontrado`); process.exit(1); }
  return data.id;
}

async function getProductId(rid, name) {
  const { data } = await svc.from('products')
    .select('id').eq('restaurant_id', rid).eq('name', name).is('deleted_at', null).maybeSingle();
  return data?.id ?? null;
}

// ── A) Re-subir imágenes corregidas ──────────────────────────────────────────

async function replaceImage(rid, img) {
  const localPath = join(IMG_DIR, img.dir, img.file);
  if (!existsSync(localPath)) { warn(`Archivo no encontrado: ${localPath}`); return; }

  const pid = await getProductId(rid, img.productName);
  if (!pid) { warn(`Producto no encontrado: "${img.productName}"`); return; }

  // Buscar la imagen existente en esa posición
  const { data: existing } = await svc.from('product_images')
    .select('id, storage_path')
    .eq('product_id', pid)
    .eq('restaurant_id', rid)
    .eq('position', img.pos)
    .maybeSingle();

  if (!existing) {
    warn(`No se encontró imagen en posición ${img.pos} para "${img.productName}"`);
    return;
  }

  if (DRY_RUN) {
    dry(`Reemplazaría ${existing.storage_path} → nueva versión de ${img.file}`);
    return;
  }

  const buf = readFileSync(localPath);
  const newPath = `${rid}/${pid}/${Date.now()}_${img.file.replace(/\s+/g,'_')}`;

  // Subir nueva versión
  const { error: upErr } = await svc.storage.from('product-images')
    .upload(newPath, buf, { contentType: 'image/jpeg', upsert: false });
  if (upErr) { warn(`Upload ${img.file}: ${upErr.message}`); return; }

  // Actualizar registro en BD
  const { error: dbErr } = await svc.from('product_images')
    .update({ storage_path: newPath, alt_text: img.alt })
    .eq('id', existing.id)
    .eq('restaurant_id', rid);
  if (dbErr) { warn(`DB update ${img.file}: ${dbErr.message}`); return; }

  // Eliminar la versión anterior de Storage
  await svc.storage.from('product-images').remove([existing.storage_path]);

  ok(`"${img.productName}" pos ${img.pos} → ${newPath.split('/').pop()}`);
}

// ── B) Añadir grupo de opciones de color ─────────────────────────────────────

async function ensureColorGroup(rid, group) {
  const pid = await getProductId(rid, group.productName);
  if (!pid) { warn(`Producto no encontrado: "${group.productName}"`); return; }

  // Verificar si ya existe un grupo "Color"
  const { data: existing } = await svc.from('option_groups')
    .select('id, name')
    .eq('product_id', pid)
    .eq('restaurant_id', rid)
    .eq('name', 'Color')
    .maybeSingle();

  if (existing) {
    skip(`Grupo "Color" ya existe en "${group.productName}"`);
    return;
  }

  if (DRY_RUN) {
    dry(`Añadiría grupo "Color" a "${group.productName}": ${group.colors.join(', ')}`);
    return;
  }

  // Obtener datos actuales del producto para el upsert
  const { data: prod } = await svc.from('products')
    .select('name, category_id, description, base_price_cents, image_fit')
    .eq('id', pid).maybeSingle();

  // Obtener variantes existentes
  const { data: variants } = await svc.from('product_variants')
    .select('name, price_cents, is_available, position')
    .eq('product_id', pid)
    .eq('restaurant_id', rid)
    .order('position');

  const { data: newPid, error } = await svc.rpc('upsert_product_admin', {
    p_restaurant_id: rid,
    p_product: {
      id:               pid,
      name:             prod.name,
      category_id:      prod.category_id,
      description:      prod.description,
      base_price_cents: prod.base_price_cents,
      is_published:     false,
      is_available:     true,
      image_fit:        prod.image_fit ?? 'contain',
    },
    p_variants:      (variants ?? []).map(v => ({
      name: v.name, price_cents: v.price_cents, is_available: v.is_available,
    })),
    p_option_groups: [{
      name:           'Color',
      min_selections: 1,
      max_selections: 1,
      options:        group.colors.map((c, i) => ({
        name:              c,
        price_delta_cents: 0,
        is_available:      true,
        position:          i,
      })),
    }],
  });

  if (error) { warn(`Option group "${group.productName}": ${error.message}`); return; }
  ok(`"${group.productName}" → Color: ${group.colors.join(', ')}`);
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  log(`\n${'═'.repeat(60)}`);
  log(`  Pimienta Pet Shop — Actualización ${DRY_RUN ? '(SIMULACIÓN)' : '(REAL)'}`);
  log(`${'═'.repeat(60)}`);
  if (!DRY_RUN) {
    log('  ⚠️  Escritura real — 3 s para cancelar...\n');
    await new Promise(r => setTimeout(r, 3000));
  }

  const rid = await getRestaurantId();
  ok(`Restaurante: ${rid}`);

  step('A. Imágenes corregidas (bleed eliminado)');
  for (const img of FIXED_IMAGES) {
    await replaceImage(rid, img);
  }

  step('B. Grupos de opciones — Color');
  for (const group of COLOR_GROUPS) {
    await ensureColorGroup(rid, group);
  }

  log(`\n${'─'.repeat(60)}`);
  log(`  Listo. Imágenes: ${FIXED_IMAGES.length} re-subidas. Colores: ${COLOR_GROUPS.length} productos.`);
  log(`  Vista previa: http://localhost:3100/r/${SLUG}/preview?t=<token>`);
  log(`${'─'.repeat(60)}\n`);
}

main().catch(e => { log(`\n❌ FATAL: ${e.message}`); process.exit(1); });
