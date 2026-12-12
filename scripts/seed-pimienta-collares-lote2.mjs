/**
 * seed-pimienta-collares-lote2.mjs
 *
 * Agrega dos productos de collar/correa a Pimienta Pet Shop:
 *   1. Conjunto de collar y correa — Remate por detalles  $12  (burdeos, sin tallas)
 *   2. Conjunto de collar y correa                        $20  (negro, tallas S/M/L)
 *
 * Uso:
 *   node --env-file=.env.local scripts/seed-pimienta-collares-lote2.mjs --dry-run
 *   node --env-file=.env.local scripts/seed-pimienta-collares-lote2.mjs
 */

import { createClient }     from '@supabase/supabase-js';
import { execSync }         from 'child_process';
import { readFileSync, writeFileSync, existsSync, mkdirSync, unlinkSync } from 'fs';
import { join, dirname }   from 'path';
import { fileURLToPath }   from 'url';
import { tmpdir }          from 'os';

const __filename = fileURLToPath(import.meta.url);
const __dirname  = dirname(__filename);
const DRY_RUN    = process.argv.includes('--dry-run');

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !SERVICE_KEY) { console.error('Faltan env vars'); process.exit(1); }

const svc = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
const SLUG = 'pimientapetshop';
const HOME = process.env.HOME ?? '/Users/fernandao2307';

const log  = m => process.stdout.write(m + '\n');
const ok   = m => log(`  ✅ ${m}`);
const warn = m => log(`  ⚠️  ${m}`);
const skip = m => log(`  ⏭  ${m}`);
const dry  = m => log(`  [DRY] ${m}`);
const step = m => log(`\n── ${m}`);

// ── Imágenes fuente ─────────────────────────────────────────────
const IMG_BURDEOS = join(HOME, 'Downloads', 'Set de collar y correa trenzada burdeos.png');
const IMG_NEGRO   = join(HOME, 'Downloads', 'Set de collar y correa trenzada.png');

// ── Productos a crear ───────────────────────────────────────────
const PRODUCTS = [
  {
    key:          'remate',
    name:         'Conjunto de collar y correa — Remate por detalles',
    description:  'Incluye collar y correa. Producto en remate por detalles. Consulta los detalles antes de comprar.',
    price_cents:  1200,
    imgSrc:       IMG_BURDEOS,
    imgAlt:       'Conjunto de collar y correa burdeos — Remate por detalles',
    imgFilename:  'burdeos-remate.jpg',
    tallas:       [],
  },
  {
    key:          'negro',
    name:         'Conjunto de collar y correa',
    description:  'Conjunto de collar y correa. Disponible en tallas S, M y L.',
    price_cents:  2000,
    imgSrc:       IMG_NEGRO,
    imgAlt:       'Conjunto de collar y correa negro',
    imgFilename:  'negro.jpg',
    tallas:       ['S', 'M', 'L'],
  },
];

// ── 0. Restaurante ───────────────────────────────────────────────
step('Verificando restaurante');
const { data: rest } = await svc.from('restaurants')
  .select('id,name,status').eq('slug', SLUG).maybeSingle();
if (!rest) { log('❌ Restaurante no encontrado'); process.exit(1); }
log(`  ${rest.name} (${rest.id}) [${rest.status}]`);

// ── 1. Categoría "Collares y correas" ───────────────────────────
step('Buscando categoría "Collares y correas"');
const { data: cat } = await svc.from('categories')
  .select('id,name').eq('restaurant_id', rest.id)
  .ilike('name', 'Collares y correas').maybeSingle();
if (!cat) { log('❌ Categoría "Collares y correas" no encontrada'); process.exit(1); }
ok(`Categoría: ${cat.name} (${cat.id})`);

// ── 2. Verificar archivos de imagen ─────────────────────────────
step('Verificando archivos de imagen');
for (const p of PRODUCTS) {
  if (!existsSync(p.imgSrc)) {
    log(`❌ No encontrado: ${p.imgSrc}`);
    process.exit(1);
  }
  ok(`Encontrado: ${p.imgSrc.split('/').pop()}`);
}

// ── 3. Redimensionar imágenes a 1080×1080 con Python ─────────────
step('Preparando imágenes 1080×1080');

function resizeImage(srcPath, destPath) {
  const script = `
from PIL import Image
img = Image.open(r'${srcPath}').convert('RGB')
img = img.resize((1080, 1080), Image.LANCZOS)
img.save(r'${destPath}', 'JPEG', quality=92, optimize=True)
print('OK', img.size)
`;
  const result = execSync(`python3 -c "${script.replace(/"/g, '\\"')}"`, { encoding: 'utf8' });
  return result.trim();
}

const tmpDir = join(tmpdir(), 'pimienta-lote2-' + Date.now());
mkdirSync(tmpDir, { recursive: true });

const resizedPaths = {};
for (const p of PRODUCTS) {
  const dest = join(tmpDir, p.imgFilename);
  if (DRY_RUN) {
    dry(`Redimensionaría ${p.imgSrc.split('/').pop()} → ${p.imgFilename} 1080×1080`);
    resizedPaths[p.key] = dest;
    continue;
  }
  const result = resizeImage(p.imgSrc, dest);
  ok(`${p.imgFilename}: ${result}`);
  resizedPaths[p.key] = dest;
}

// ── 4. Verificar duplicados ──────────────────────────────────────
step('Verificando duplicados');
const { data: existing } = await svc.from('products')
  .select('id,name,is_published')
  .eq('restaurant_id', rest.id)
  .is('deleted_at', null);

const existingNames = new Set(existing.map(p => p.name.toLowerCase().trim()));

for (const p of PRODUCTS) {
  if (existingNames.has(p.name.toLowerCase().trim())) {
    warn(`Ya existe un producto con nombre exacto: "${p.name}" — se omitirá.`);
    p.skip = true;
  } else {
    ok(`Sin duplicado: "${p.name}"`);
  }
}

// ── 5. Posición siguiente en la categoría ───────────────────────
const { data: collarProds } = await svc.from('products')
  .select('position').eq('restaurant_id', rest.id).eq('category_id', cat.id).is('deleted_at', null);
const maxPos = collarProds?.length ? Math.max(...collarProds.map(p => p.position ?? 0)) : -1;

// ── 6. Crear productos ───────────────────────────────────────────
step('Creando productos');

for (let i = 0; i < PRODUCTS.length; i++) {
  const p = PRODUCTS[i];
  if (p.skip) { skip(`${p.name}: omitido (duplicado)`); continue; }
  if (DRY_RUN) {
    dry(`Crearía: "${p.name}" $${p.price_cents / 100} cat="${cat.name}" pos=${maxPos + 1 + i}`);
    p.productId = `dry-${p.key}`;
    continue;
  }

  const { data: prod, error } = await svc.from('products').insert({
    restaurant_id:    rest.id,
    category_id:      cat.id,
    name:             p.name,
    description:      p.description,
    base_price_cents: p.price_cents,
    is_available:     true,
    is_published:     true,
    position:         maxPos + 1 + i,
  }).select('id').single();

  if (error) { log(`❌ Error creando "${p.name}": ${error.message}`); process.exit(1); }
  p.productId = prod.id;
  ok(`Creado: "${p.name}" (${prod.id})`);
}

// ── 7. Subir imágenes y registrar en product_images ─────────────
step('Subiendo imágenes');

for (const p of PRODUCTS) {
  if (p.skip || !p.productId) continue;

  if (DRY_RUN) {
    dry(`Subiría imagen para "${p.name}"`);
    continue;
  }

  if (!existsSync(resizedPaths[p.key])) {
    warn(`Imagen redimensionada no encontrada para ${p.name}`);
    continue;
  }

  const ts       = Date.now();
  const filename = `${ts}_${p.imgFilename}`;
  const folder   = `${rest.id}/${p.productId}`;
  const path     = `${folder}/${filename}`;

  const fileData = readFileSync(resizedPaths[p.key]);

  const { error: upErr } = await svc.storage
    .from('product-images')
    .upload(path, fileData, { contentType: 'image/jpeg', upsert: false });

  if (upErr) {
    warn(`Error subiendo imagen de "${p.name}": ${upErr.message}`);
    continue;
  }
  ok(`Imagen subida: product-images/${path}`);

  const { error: imgErr } = await svc.from('product_images').insert({
    product_id:    p.productId,
    restaurant_id: rest.id,
    storage_path:  path,
    alt_text:      p.imgAlt,
    position:      0,
  });
  if (imgErr) warn(`Error registrando imagen: ${imgErr.message}`);
  else ok(`Imagen registrada (pos 0)`);
}

// ── 8. Crear variantes de talla para producto negro ─────────────
step('Creando variantes de talla');

for (const p of PRODUCTS) {
  if (p.skip || !p.tallas.length) { skip(`${p.name}: sin tallas`); continue; }
  if (!p.productId) continue;

  if (DRY_RUN) {
    dry(`Crearía variantes ${p.tallas.join(', ')} para "${p.name}"`);
    continue;
  }

  for (let i = 0; i < p.tallas.length; i++) {
    const { error } = await svc.from('product_variants').insert({
      restaurant_id: rest.id,
      product_id:    p.productId,
      name:          p.tallas[i],
      price_cents:   0,
      is_available:  true,
      position:      i,
    });
    if (error) warn(`Error creando variante "${p.tallas[i]}": ${error.message}`);
    else ok(`Variante "${p.tallas[i]}" creada`);
  }
}

// ── 9. Limpiar archivos temporales ───────────────────────────────
if (!DRY_RUN) {
  for (const p of PRODUCTS) {
    const tmp = resizedPaths[p.key];
    if (tmp && existsSync(tmp)) unlinkSync(tmp);
  }
}

// ── 10. Verificación final ───────────────────────────────────────
step('Verificación final en DB');

if (!DRY_RUN) {
  for (const p of PRODUCTS) {
    if (p.skip || !p.productId) continue;

    const { data: prod } = await svc.from('products')
      .select('id,name,base_price_cents,is_published,category_id')
      .eq('id', p.productId).single();

    const { data: imgs } = await svc.from('product_images')
      .select('alt_text,position').eq('product_id', p.productId).order('position');

    const { data: variants } = await svc.from('product_variants')
      .select('name,price_cents').eq('product_id', p.productId).order('position');

    log(`\n  ${prod.name}`);
    log(`    precio: $${prod.base_price_cents / 100} | publicado: ${prod.is_published}`);
    log(`    imágenes: ${imgs.map(i => `[${i.position}] ${i.alt_text}`).join(', ')}`);
    log(`    variantes: ${variants.length ? variants.map(v => v.name).join(', ') : '(ninguna)'}`);
  }
}

log('\n── RESUMEN ──────────────────────────────────────────────────');
log(DRY_RUN ? '  [DRY RUN] Sin cambios reales' : '  Importación completada en producción');
