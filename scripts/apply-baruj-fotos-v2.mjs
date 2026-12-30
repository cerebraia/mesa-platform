/**
 * apply-baruj-fotos-v2.mjs — Aplica 32 fotos actualizadas a BARUJ HASHEN YESHUA, C.A.
 *
 * Lee datos/actualizacion_imagenes.json (32 entradas, accion=actualizar_solo_imagen).
 * NO aplica las 3 entradas de fotos_por_confirmar.json.
 * NO modifica precios, nombres, categorías, stock ni estado de publicación.
 *
 * Idempotente: detecta si la nueva ruta ya está registrada y la salta.
 * Usa rutas /v2/ en Storage para evitar caché de la imagen anterior.
 *
 * Uso:
 *   node --env-file=.env.local scripts/apply-baruj-fotos-v2.mjs --dry-run
 *   node --env-file=.env.local scripts/apply-baruj-fotos-v2.mjs --run
 */
import { createClient }             from '@supabase/supabase-js';
import { readFileSync, existsSync } from 'fs';
import { join, dirname }            from 'path';
import { fileURLToPath }            from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DRY_RUN   = !process.argv.includes('--run');

const URL_SB  = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SVC_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL_SB || !SVC_KEY) { console.error('❌ Faltan credenciales'); process.exit(1); }

const svc = createClient(URL_SB, SVC_KEY, { auth: { autoRefreshToken: false, persistSession: false } });

const RID     = '4d7c67e7-16c9-43a4-8dcc-a232e4e04534';
const PKG_DIR = join(__dirname, '..', 'catalogos', 'Baruj_Hashen_Yeshua', 'Baruj_Actualizacion_v2');

const log  = m => process.stdout.write(m + '\n');
const ok   = m => log(`  ✅ ${m}`);
const warn = m => log(`  ⚠️  ${m}`);
const skip = m => log(`  ⏭  ${m}`);
const dry  = m => log(`  [DRY] ${m}`);

log(DRY_RUN
  ? '\n╔══ DRY RUN ══════════════════════════════╗\n║ Sin cambios reales                      ║\n╚═════════════════════════════════════════╝\n'
  : '\n╔══ REAL ═════════════════════════════════╗\n║ Aplicando fotos en producción           ║\n╚═════════════════════════════════════════╝\n');

// ── Leer manifiestos ──────────────────────────────────────────────────────────
const actualizaciones = JSON.parse(readFileSync(join(PKG_DIR, 'datos', 'actualizacion_imagenes.json'), 'utf-8'));
const noAplicar       = JSON.parse(readFileSync(join(PKG_DIR, 'datos', 'fotos_por_confirmar.json'), 'utf-8'));
const noAplicarCodes  = new Set(noAplicar.map(e => e.referencia_importacion));

log(`Entradas en actualizacion_imagenes: ${actualizaciones.length}`);
log(`Entradas en fotos_por_confirmar (no aplicar): ${noAplicar.length}`);
log(`Códigos NO aplicar: ${[...noAplicarCodes].join(', ')}`);

// Verificar que ninguna entrada en actualizacion_imagenes.json está en no_aplicar
const invalid = actualizaciones.filter(e => noAplicarCodes.has(e.referencia_importacion));
if (invalid.length) {
  log(`❌ Inconsistencia: estas refs están en ambos archivos: ${invalid.map(e=>e.referencia_importacion).join(', ')}`);
  process.exit(1);
}

// Solo procesar las de accion=actualizar_solo_imagen
const toApply = actualizaciones.filter(e => e.accion === 'actualizar_solo_imagen');
log(`A procesar: ${toApply.length}`);
log('');

// ── Cargar catalog_import_refs de Baruj ───────────────────────────────────────
const { data: refs } = await svc.from('catalog_import_refs')
  .select('source_ref, product_id')
  .eq('restaurant_id', RID);
const refMap = new Map((refs ?? []).map(r => [r.source_ref, r.product_id]));
log(`Refs de importación cargadas: ${refMap.size}`);

// ── Cargar imágenes existentes para detección rápida ─────────────────────────
const { data: existingImgs } = await svc.from('product_images')
  .select('id, product_id, storage_path, position')
  .eq('restaurant_id', RID);
// Map: productId → list of images
const imgByProduct = new Map();
for (const img of (existingImgs ?? [])) {
  if (!imgByProduct.has(img.product_id)) imgByProduct.set(img.product_id, []);
  imgByProduct.get(img.product_id).push(img);
}
log(`Imágenes registradas: ${(existingImgs ?? []).length}`);
log('');

const stats = { applied: 0, skipped: 0, errors: 0, noRef: 0 };

for (const entry of toApply) {
  const { codigo, referencia_importacion, archivo, nombre_de_referencia } = entry;

  // Verificar que no está en la lista de no-aplicar (doble check)
  if (noAplicarCodes.has(referencia_importacion)) {
    warn(`${referencia_importacion}: en lista de NO aplicar — omitiendo`);
    stats.errors++;
    continue;
  }

  // Localizar producto por referencia de importación
  const productId = refMap.get(referencia_importacion);
  if (!productId) {
    warn(`${referencia_importacion}: sin correspondencia en catalog_import_refs`);
    stats.noRef++;
    continue;
  }

  // Ruta de almacenamiento: /v2/ para evitar caché
  const imgLocalPath = join(PKG_DIR, archivo);
  const fileName     = archivo.split('/').pop(); // e.g. "ASI0116-v2.webp"
  const storePath    = `${RID}/${referencia_importacion.toLowerCase()}/v2/${fileName}`;

  if (!existsSync(imgLocalPath)) {
    warn(`${referencia_importacion}: archivo no encontrado: ${imgLocalPath}`);
    stats.errors++;
    continue;
  }

  // Verificar si esta ruta ya está registrada (idempotencia)
  const productImgs = imgByProduct.get(productId) ?? [];
  const alreadyApplied = productImgs.some(i => i.storage_path === storePath);
  if (alreadyApplied) {
    skip(`${codigo} ${referencia_importacion}: ya aplicado (${storePath.split('/').pop()})`);
    stats.skipped++;
    continue;
  }

  if (DRY_RUN) {
    dry(`${codigo} "${nombre_de_referencia.substring(0,40)}" → ${storePath}`);
    stats.applied++;
    continue;
  }

  // Subir imagen v2
  const buf = readFileSync(imgLocalPath);
  const { error: upErr } = await svc.storage
    .from('product-images')
    .upload(storePath, buf, { contentType: 'image/webp', upsert: true });

  if (upErr) {
    warn(`${referencia_importacion} upload: ${upErr.message}`);
    stats.errors++;
    continue;
  }

  // Marcar la imagen v2 como principal (position=0) en product_images.
  // Si hay una imagen previa en position=0, la movemos a position=1.
  const prevPrimary = productImgs.find(i => i.position === 0);

  // Insertar nueva imagen v2 en position=0
  const { error: imgErr } = await svc.from('product_images').insert({
    product_id:    productId,
    restaurant_id: RID,
    storage_path:  storePath,
    alt_text:      nombre_de_referencia.substring(0, 200),
    position:      0,
  });

  if (imgErr) {
    if (!imgErr.message.includes('duplicate')) {
      warn(`${referencia_importacion} img_record: ${imgErr.message}`);
      stats.errors++;
      continue;
    }
  }

  // Mover imagen previa a position=1 si existía en position=0
  if (prevPrimary) {
    await svc.from('product_images')
      .update({ position: 1 })
      .eq('id', prevPrimary.id)
      .eq('restaurant_id', RID);
  }

  ok(`${codigo} "${nombre_de_referencia.substring(0,40)}" → ${fileName}`);
  stats.applied++;
}

log('');
log('── Resumen');
log(`  Aplicadas:    ${stats.applied}`);
log(`  Omitidas:     ${stats.skipped}`);
log(`  Sin ref:      ${stats.noRef}`);
log(`  Errores:      ${stats.errors}`);
log(`  NO aplicadas (revisión): ${noAplicarCodes.size}`);
log('');

if (stats.noRef > 0) {
  log('  Refs sin correspondencia (reportar al cliente):');
  for (const entry of toApply) {
    if (!refMap.get(entry.referencia_importacion)) {
      log(`    ${entry.referencia_importacion} — ${entry.nombre_de_referencia}`);
    }
  }
}

log('');
log('  Casos pendientes de revisión (NO aplicados):');
for (const e of noAplicar) {
  log(`    ${e.codigo} ${e.referencia_importacion}: ${e.motivo}`);
}

if (DRY_RUN) {
  log('\nEjecuta con --run para aplicar los cambios reales.\n');
} else {
  log('\n✅ Fotos aplicadas.');
}
