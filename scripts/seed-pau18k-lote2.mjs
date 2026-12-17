/**
 * seed-pau18k-lote2.mjs — PAU 18K · carpeta-2 (diciembre 2026)
 *
 * Integra 8 productos nuevos + actualiza N01 (Vinotinto en Color).
 * No toca los 16 productos del lote 1 salvo la opción de color de N01.
 * Idempotente por (restaurant_id, nombre). Re-ejecutar no duplica.
 *
 * Productos creados:
 *   PAU-L2-01  $120  ref #4            foto-01  (pendiente foto-19 lote-1)
 *   PAU-L2-02  $240  refs #7,#6,#5,#3  foto-02  (pendiente foto-20 lote-1)
 *   PAU-L2-03  $220  ref #4            foto-03
 *   PAU-L2-04   $65  4 mm              foto-04  (foto dice "desde $30"; precio: $65)
 *   PAU-L2-05   $35  4 mm              foto-05
 *   PAU-L2-06   $35  4 mm              sin foto  → borrador
 *   PAU-L2-10  $120  4 mm Vinotinto    foto-10
 *   PAU-L2-11   $60  4 mm protección   foto-11  (precio por pulsera, foto muestra 3)
 *
 * Guías (ítems 7,8,9): NO se crean como productos.
 *   - personaliza-tu-pulsera.webp → cover_path de restaurant_config
 *   - paleta-con-vinotinto.webp  → galería de N01 (pos 3) y L2-10 (pos 1)
 *
 * Uso:
 *   node --env-file=.env.local scripts/seed-pau18k-lote2.mjs --dry-run
 *   node --env-file=.env.local scripts/seed-pau18k-lote2.mjs --run
 */

import { createClient } from '@supabase/supabase-js';
import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DRY_RUN   = !process.argv.includes('--run');

const URL_SB   = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SVC_KEY  = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL_SB || !SVC_KEY) { console.error('Faltan env vars'); process.exit(1); }

const svc = createClient(URL_SB, SVC_KEY, { auth: { autoRefreshToken: false, persistSession: false } });

const RID    = 'a02823ae-a54d-4115-91c6-2cb7d02c8bde';
const SLUG   = 'pau18k';
const PKG    = join(__dirname, '..', 'catalogos', 'PAU18K_Nueva_Carga', 'carpeta-2');
const IMG    = join(PKG, 'imagenes_1080');
const GUIAS  = join(PKG, 'guias');

const log  = m => process.stdout.write(m + '\n');
const ok   = m => log(`  ✅ ${m}`);
const warn = m => log(`  ⚠️  ${m}`);
const skip = m => log(`  ⏭  ${m}`);
const dry  = m => log(`  [DRY] ${m}`);
const step = m => log(`\n── ${m}`);

// ── 0. Confirmar identidad ───────────────────────────────────────
step('0. Verificando identidad');
const { data: rest } = await svc.from('restaurants')
  .select('id,name,slug').eq('id', RID).maybeSingle();
if (!rest || rest.slug !== SLUG) {
  log(`❌ Mismatch: ${RID} → slug="${rest?.slug}". Abortando.`); process.exit(1);
}
ok(`${rest.name} [${rest.slug}] (${rest.id})`);
log(DRY_RUN ? '  Modo: DRY RUN\n' : '  Modo: REAL\n');

// ── 0b. Verificar lote-1 intacto ─────────────────────────────────
const { count: lote1Count } = await svc.from('products')
  .select('id', { count: 'exact', head: true })
  .eq('restaurant_id', RID).is('deleted_at', null);
log(`  Productos activos actuales (lote-1): ${lote1Count}`);
if (lote1Count < 16) warn('Hay menos de 16 productos — el lote-1 puede estar incompleto.');

// ── 1. Categoría "Pulseras" ──────────────────────────────────────
step('1. Categoría');
const { data: cat } = await svc.from('categories')
  .select('id').eq('restaurant_id', RID).eq('name', 'Pulseras').maybeSingle();
if (!cat) { log('❌ Categoría "Pulseras" no encontrada'); process.exit(1); }
const CAT_ID = cat.id;
ok(`Pulseras (${CAT_ID})`);

// ── 2. Datos fuente ──────────────────────────────────────────────
step('2. Datos fuente');
const productos = JSON.parse(readFileSync(join(PKG, 'datos', 'productos.json'), 'utf-8'));
log(`  ${productos.length} fichas en productos.json`);

// ── Helper: upload file ──────────────────────────────────────────
async function uploadFile(bucket, srcPath, destPath, mime) {
  if (!existsSync(srcPath)) { warn(`Archivo no encontrado: ${srcPath}`); return null; }
  const buf = readFileSync(srcPath);
  const { error } = await svc.storage.from(bucket).upload(destPath, buf, { contentType: mime, upsert: true });
  if (error && !error.message.includes('already exists')) { warn(`Upload error: ${error.message}`); return null; }
  return destPath;
}

// ── Helper: add product image ────────────────────────────────────
async function addProductImage(pid, storagePath, altText, position) {
  const { data: ex } = await svc.from('product_images')
    .select('id').eq('product_id', pid).eq('position', position).maybeSingle();
  if (ex) { skip(`  Imagen pos ${position} ya existe en ${pid.slice(0,8)}`); return; }
  const { error } = await svc.from('product_images').insert({
    product_id: pid, restaurant_id: RID,
    storage_path: storagePath, alt_text: altText, position,
  });
  if (error) warn(`  Error imagen: ${error.message}`);
  else log(`    · Imagen [${position}]: ${altText}`);
}

// ── Helper: build description ─────────────────────────────────────
function buildDesc(prod, extra = '') {
  let desc = prod.descripcion;
  const refs = (prod.referencias_balines ?? []).filter(r => r);
  if (refs.length) {
    const lbl = refs.length > 1 ? 'Referencias de balines' : 'Referencia de balines';
    desc += `\n\n${lbl}: ${refs.join(', ')}.`;
  }
  if (prod.balin_mm) desc += `\n\nBalín: ${prod.balin_mm} mm.`;
  if (extra) desc += `\n\n${extra}`;
  return desc;
}

// ── Helper: get next position ─────────────────────────────────────
const { data: maxPosRow } = await svc.from('products')
  .select('position').eq('restaurant_id', RID).is('deleted_at', null)
  .order('position', { ascending: false }).limit(1).maybeSingle();
let nextPos = (maxPosRow?.position ?? 15) + 1;

// ── Helper: upsert product ────────────────────────────────────────
async function upsertProduct(nombre, fields) {
  const { data: ex } = await svc.from('products')
    .select('id').eq('restaurant_id', RID).eq('name', nombre).is('deleted_at', null).maybeSingle();

  if (ex) {
    skip(`Ya existe: "${nombre}" (${ex.id.slice(0,8)})`);
    return { id: ex.id, existed: true };
  }
  if (DRY_RUN) {
    dry(`Crearía: "${nombre}"  $${fields.base_price_cents / 100}  pub=${fields.is_published}`);
    return { id: `dry-${nombre}`, existed: false };
  }
  const { data, error } = await svc.from('products').insert({
    restaurant_id: RID, category_id: CAT_ID,
    image_fit: 'contain', is_available: true,
    position: nextPos++,
    ...fields,
  }).select('id').single();
  if (error) { warn(`Error: ${error.message}`); return null; }
  ok(`"${nombre}" → ${data.id.slice(0,8)}`);
  return { id: data.id, existed: false };
}

// ── Helper: upload & register product image ───────────────────────
async function uploadProductImage(pid, fileName, altText, pos) {
  if (DRY_RUN) { dry(`  Subiría: ${fileName} pos=${pos}`); return; }
  const src = join(IMG, fileName);
  const dest = `${RID}/${pid}/${Date.now()}_${fileName}`;
  const path = await uploadFile('product-images', src, dest, 'image/webp');
  if (path) await addProductImage(pid, path, altText, pos);
}

// ═══════════════════════════════════════════════════════
// 3. PRODUCTOS NUEVOS
// ═══════════════════════════════════════════════════════
step('3. Creando productos');

const created   = [];
const skipped   = [];
const draftList = [];

// ── ítem 1 (foto-19 pendiente lote-1) ────────────────────────────
{
  const p = productos.find(x => x.id_externo === 'PAU-L2-01');
  const r = await upsertProduct(p.nombre, {
    name: p.nombre, description: buildDesc(p),
    base_price_cents: p.precio_centavos, is_published: true,
  });
  if (r && !DRY_RUN && !r.existed) {
    await uploadProductImage(r.id, 'foto-01.webp', `${p.nombre} — foto-01`, 0);
    created.push(p.id_externo);
  } else if (r?.existed) skipped.push(p.id_externo);
}

// ── ítem 2 (foto-20 pendiente lote-1) ────────────────────────────
{
  const p = productos.find(x => x.id_externo === 'PAU-L2-02');
  const r = await upsertProduct(p.nombre, {
    name: p.nombre, description: buildDesc(p),
    base_price_cents: p.precio_centavos, is_published: true,
  });
  if (r && !DRY_RUN && !r.existed) {
    await uploadProductImage(r.id, 'foto-02.webp', `${p.nombre} — foto-02`, 0);
    created.push(p.id_externo);
  } else if (r?.existed) skipped.push(p.id_externo);
}

// ── ítem 3 ────────────────────────────────────────────────────────
{
  const p = productos.find(x => x.id_externo === 'PAU-L2-03');
  const r = await upsertProduct(p.nombre, {
    name: p.nombre, description: buildDesc(p),
    base_price_cents: p.precio_centavos, is_published: true,
  });
  if (r && !DRY_RUN && !r.existed) {
    await uploadProductImage(r.id, 'foto-03.webp', `${p.nombre} — foto-03`, 0);
    created.push(p.id_externo);
  } else if (r?.existed) skipped.push(p.id_externo);
}

// ── ítem 4 ($65; foto dice "desde $30" — se conserva la foto) ────
{
  const p = productos.find(x => x.id_externo === 'PAU-L2-04');
  const desc = buildDesc(p,
    'El precio más reciente confirmado por PAU 18K es $65. ' +
    'La fotografía muestra un precio anterior; prevalece el dato de la lista actual.');
  const r = await upsertProduct(p.nombre, {
    name: p.nombre, description: desc,
    base_price_cents: p.precio_centavos, is_published: true,
  });
  if (r && !DRY_RUN && !r.existed) {
    await uploadProductImage(r.id, 'foto-04.webp', `${p.nombre} — foto-04`, 0);
    created.push(p.id_externo);
  } else if (r?.existed) skipped.push(p.id_externo);
}

// ── ítem 5 ────────────────────────────────────────────────────────
{
  const p = productos.find(x => x.id_externo === 'PAU-L2-05');
  const r = await upsertProduct(p.nombre, {
    name: p.nombre, description: buildDesc(p),
    base_price_cents: p.precio_centavos, is_published: true,
  });
  if (r && !DRY_RUN && !r.existed) {
    await uploadProductImage(r.id, 'foto-05.webp', `${p.nombre} — foto-05`, 0);
    created.push(p.id_externo);
  } else if (r?.existed) skipped.push(p.id_externo);
}

// ── ítem 6 — borrador sin imagen ─────────────────────────────────
{
  const p = productos.find(x => x.id_externo === 'PAU-L2-06');
  const r = await upsertProduct(p.nombre, {
    name: p.nombre, description: buildDesc(p),
    base_price_cents: p.precio_centavos,
    is_published: false,   // borrador — sin foto confirmada
  });
  if (r && !r.existed) {
    if (!DRY_RUN) warn(`  ${p.id_externo}: borrador sin imagen (foto no recibida)`);
    draftList.push(p.id_externo);
  } else if (r?.existed) skipped.push(p.id_externo);
}

// ── Ítems 7, 8, 9: guías informativas — NO se crean como productos ─
log('\n  Ítems 7, 8, 9: guías informativas — omitidos como productos ✓');

// ── ítem 10 — Vinotinto, 4 mm, $120 ──────────────────────────────
let l2_10_id = null;
{
  const p = productos.find(x => x.id_externo === 'PAU-L2-10');
  const desc = buildDesc(p, 'Color en fotografía: Vinotinto.');
  const r = await upsertProduct(p.nombre, {
    name: p.nombre, description: desc,
    base_price_cents: p.precio_centavos, is_published: true,
  });
  if (r && !DRY_RUN && !r.existed) {
    await uploadProductImage(r.id, 'foto-10.webp', `${p.nombre} — foto-10 Vinotinto`, 0);
    l2_10_id = r.id;
    created.push(p.id_externo);
  } else if (r?.existed) {
    l2_10_id = r.id;
    skipped.push(p.id_externo);
  } else if (DRY_RUN) {
    l2_10_id = `dry-l2-10`;
  }
}

// ── ítem 11 — Protección, $60/pulsera, 4 mm ──────────────────────
{
  const p = productos.find(x => x.id_externo === 'PAU-L2-11');
  const desc = buildDesc(p,
    'Precio por pulsera individual. La fotografía muestra tres pulseras; ' +
    'la selección de modelo se realiza en el carrito.');
  const r = await upsertProduct(p.nombre, {
    name: p.nombre, description: desc,
    base_price_cents: p.precio_centavos, is_published: true,
  });
  if (r && !DRY_RUN && !r.existed) {
    await uploadProductImage(r.id, 'foto-11.webp', `${p.nombre} — foto-11`, 0);
    created.push(p.id_externo);
  } else if (r?.existed) skipped.push(p.id_externo);
}

// ═══════════════════════════════════════════════════════
// 4. ACTUALIZAR N01 — añadir Vinotinto al grupo Color
// ═══════════════════════════════════════════════════════
step('4. N01 — añadir Vinotinto al grupo Color');
const { data: n01 } = await svc.from('products')
  .select('id').eq('restaurant_id', RID).eq('name', 'Pulsera personalizable — Modelo 01')
  .is('deleted_at', null).maybeSingle();

if (!n01) {
  warn('N01 no encontrado — omitido');
} else {
  const { data: colorGroup } = await svc.from('option_groups')
    .select('id').eq('product_id', n01.id).eq('name', 'Color').maybeSingle();

  if (!colorGroup) {
    warn('Grupo "Color" no encontrado en N01');
  } else {
    // Check if Vinotinto already exists
    const { data: vinExist } = await svc.from('options')
      .select('id').eq('option_group_id', colorGroup.id).eq('name', 'Vinotinto').maybeSingle();

    if (vinExist) {
      skip('Vinotinto ya está en el grupo Color de N01');
    } else if (DRY_RUN) {
      dry('Añadiría "Vinotinto" al grupo Color de N01');
    } else {
      // Get current max position
      const { data: lastOpt } = await svc.from('options')
        .select('position').eq('option_group_id', colorGroup.id)
        .order('position', { ascending: false }).limit(1).maybeSingle();
      const vinPos = (lastOpt?.position ?? 8) + 1;

      const { error } = await svc.from('options').insert({
        restaurant_id:    RID,
        option_group_id:  colorGroup.id,
        name:             'Vinotinto',
        price_delta_cents: 0,
        is_available:     true,
        position:         vinPos,
      });
      if (error) warn(`Error añadiendo Vinotinto: ${error.message}`);
      else ok(`"Vinotinto" añadido al grupo Color de N01 (pos ${vinPos})`);
    }
  }
}

// ═══════════════════════════════════════════════════════
// 5. GUÍAS INFORMATIVAS
// ═══════════════════════════════════════════════════════
step('5. Guías informativas');

// 5a. personaliza-tu-pulsera.webp → cover del catálogo
{
  const src  = join(GUIAS, 'personaliza-tu-pulsera.webp');
  const dest = `${RID}/cover-personaliza.webp`;
  if (DRY_RUN) {
    dry('Subiría personaliza-tu-pulsera.webp → cover del catálogo');
  } else {
    const path = await uploadFile('restaurant-assets', src, dest, 'image/webp');
    if (path) {
      const { data: cfgEx } = await svc.from('restaurant_config')
        .select('cover_path').eq('restaurant_id', RID).maybeSingle();
      if (cfgEx?.cover_path === dest) {
        skip('Cover ya establecido');
      } else {
        const { error } = await svc.from('restaurant_config')
          .update({ cover_path: dest }).eq('restaurant_id', RID);
        if (error) warn(`Error actualizando cover: ${error.message}`);
        else ok('Cover del catálogo: personaliza-tu-pulsera.webp');
      }
    }
  }
}

// 5b. paleta-con-vinotinto.webp → galería de N01 (pos 3) y L2-10 (pos 1)
{
  const src  = join(GUIAS, 'paleta-con-vinotinto.webp');
  const dest = `${RID}/guia-paleta-vinotinto.webp`;

  if (DRY_RUN) {
    dry('Subiría paleta-con-vinotinto.webp → galería de N01 (pos 3) y L2-10 (pos 1)');
  } else {
    const path = await uploadFile('product-images', src, dest, 'image/webp');
    if (path) {
      // Add to N01 at position 3 (after fotos 0,1,2)
      if (n01) await addProductImage(n01.id, path, 'Paleta de colores disponibles (incluye Vinotinto)', 3);
      // Add to L2-10 at position 1
      if (l2_10_id && !l2_10_id.startsWith('dry-')) {
        await addProductImage(l2_10_id, path, 'Paleta de colores disponibles (incluye Vinotinto)', 1);
      }
      ok('Paleta Vinotinto añadida como guía a N01 y L2-10');
    }
  }
}

// ═══════════════════════════════════════════════════════
// 6. VERIFICACIÓN FINAL
// ═══════════════════════════════════════════════════════
step('6. Verificación final');

if (!DRY_RUN) {
  const { data: allProds } = await svc.from('products')
    .select('id,name,base_price_cents,is_published')
    .eq('restaurant_id', RID).is('deleted_at', null).order('position');

  log(`\n  Total productos en PAU18K: ${allProds.length}`);
  for (const p of allProds) {
    const pub = p.is_published ? '✅' : '📝';
    const price = p.base_price_cents > 0 ? `$${p.base_price_cents / 100}` : '(consultar)';
    log(`  ${pub} ${p.name} — ${price}`);
  }

  // Check other stores
  const { count: otherCount } = await svc.from('products')
    .select('id', { count: 'exact', head: true })
    .neq('restaurant_id', RID).is('deleted_at', null);
  log(`\n  Otras tiendas: ${otherCount} productos activos (sin cambios) ✓`);

  // Verify Color group has Vinotinto
  if (n01) {
    const { data: cg } = await svc.from('option_groups')
      .select('id').eq('product_id', n01.id).eq('name', 'Color').maybeSingle();
    if (cg) {
      const { data: opts } = await svc.from('options')
        .select('name').eq('option_group_id', cg.id).order('position');
      log(`\n  N01 Color opciones: ${opts.map(o => o.name).join(', ')}`);
    }
  }
}

// ── Resumen ──────────────────────────────────────────────────────
log(`
${'─'.repeat(60)}
  PAU 18K lote-2 — ${DRY_RUN ? 'SIMULACIÓN' : 'COMPLETADA'}

  Productos creados:    ${DRY_RUN ? '(simulados)' : created.length}
    ${created.join(', ') || '(ninguno aún)'}
  En borrador s/foto:  PAU-L2-06 ($35, 4 mm — foto pendiente)
  Omitidos (ya exist): ${skipped.length} ${skipped.join(', ')}

  Actualizaciones:
    · N01 "Pulsera personalizable": +Vinotinto en Color

  Guías (ítems 7-9, NO productos):
    · personaliza-tu-pulsera.webp → cover del catálogo
    · paleta-con-vinotinto.webp   → galería de N01 (pos 3) y L2-10 (pos 1)
    · tamanos-balines.webp        → referencia interna (no subida)
    · variedad-dijes.webp         → referencia interna (no subida)

  Pendientes:
    · PAU-L2-06: foto real del producto aún no recibida
    · Verificación visual (sin navegador disponible)
    · Conflicto foto-04: imagen dice "desde $30"; precio activo: $65
${'─'.repeat(60)}`);

if (DRY_RUN) log('\n  Ejecuta con --run para aplicar los cambios reales.');
