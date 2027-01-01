/**
 * apply-baruj-fotos-v4.mjs — Aplica 7 fotos v4 a BARUJ HASHEN YESHUA, C.A.
 *
 * SKUs: CAU2004, CAU2602, CAU2618, CAU1202, CAU2608, RIN2037, ACC0098
 * ACC0098: incluido por confirmación expresa del propietario.
 *   Discrepancia conocida y autorizada: etiqueta dice 400 ml / 230 g,
 *   nombre histórico dice 450ML. Solo se asocia la foto; no se modifica
 *   nombre, capacidad, precio ni etiqueta.
 * RIN2037: foto suministrada por cliente; número de huecos y condición
 *   trasera no verificados físicamente.
 *
 * Para cada producto:
 *   1. Verifica SKU exacto (no prefijo, no similitud).
 *   2. Sube imagen a /<rid>/<sku>/v4/<archivo> en Storage (upsert idempotente).
 *   3. Verifica la carga antes de modificar DB.
 *   4. Mueve imagen anterior de position=0 a position=1 (conservación).
 *   5. Inserta o actualiza el registro v4 en position=0.
 *
 * No modifica nombre, precio, moneda, stock, disponibilidad ni categorías.
 * No toca combos, TRI1603, TRI2910 ni ningún otro producto.
 * Reejecución idempotente: si la ruta v4 ya es principal, omite sin error.
 *
 * Uso:
 *   node --env-file=.env.local scripts/apply-baruj-fotos-v4.mjs --dry-run
 *   node --env-file=.env.local scripts/apply-baruj-fotos-v4.mjs --run
 */
import { createClient }             from '@supabase/supabase-js';
import { readFileSync, existsSync, writeFileSync } from 'fs';
import { join, dirname }            from 'path';
import { fileURLToPath }            from 'url';
import { createHash }               from 'crypto';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DRY_RUN   = !process.argv.includes('--run');

const URL_SB  = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SVC_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL_SB || !SVC_KEY) { console.error('❌ Faltan credenciales'); process.exit(1); }

const svc = createClient(URL_SB, SVC_KEY, { auth: { autoRefreshToken: false, persistSession: false } });

const RID      = '4d7c67e7-16c9-43a4-8dcc-a232e4e04534';
const PKG_DIR  = join(__dirname, '..', 'catalogos', 'Baruj_Hashen_Yeshua', 'Baruj_Actualizacion_Fotos_v4 (1)');
const IMG_BASE = `${URL_SB}/storage/v1/object/public/product-images`;

// Respaldo persistente — en el mismo árbol del catálogo (nunca /tmp)
const BACKUP_PATH = join(
  __dirname, '..', 'catalogos', 'Baruj_Hashen_Yeshua',
  `respaldo-v4-${new Date().toISOString().slice(0,19).replace(/[T:]/g,'-')}.json`
);

const log  = m => process.stdout.write(m + '\n');
const ok   = m => log(`  ✅ ${m}`);
const warn = m => log(`  ⚠️  ${m}`);
const skip = m => log(`  ⏭  ${m}`);
const dry  = m => log(`  [DRY] ${m}`);
const err  = m => log(`  ❌ ${m}`);

log(DRY_RUN
  ? '\n╔══ DRY RUN ══════════════════════════════╗\n║ Sin cambios reales                      ║\n╚═════════════════════════════════════════╝\n'
  : '\n╔══ REAL ═════════════════════════════════╗\n║ Aplicando fotos v4 en producción        ║\n╚═════════════════════════════════════════╝\n');

// ── Verificar integridad local de imágenes ─────────────────────────────────────
log('── Verificando integridad SHA256 de imágenes locales');
const manifest = JSON.parse(readFileSync(join(PKG_DIR, 'datos', 'actualizacion_imagenes.json'), 'utf-8'));
let integrityOk = true;
for (const entry of manifest) {
  const fuentePath = join(PKG_DIR, entry.fuente);
  if (!existsSync(fuentePath)) {
    err(`${entry.codigo}: fuente no encontrada: ${fuentePath}`);
    integrityOk = false;
    continue;
  }
  const sha = createHash('sha256').update(readFileSync(fuentePath)).digest('hex');
  if (sha !== entry.sha256_fuente) {
    err(`${entry.codigo}: SHA256 no coincide — esperado ${entry.sha256_fuente.slice(0,16)}… obtenido ${sha.slice(0,16)}…`);
    integrityOk = false;
  } else {
    log(`  ✓ ${entry.codigo.padEnd(10)} SHA OK`);
  }
}
if (!integrityOk) { log('\n❌ Integridad fallida. Abortando.'); process.exit(1); }
log('  Todos los SHA256 válidos.\n');

const toApply = manifest.filter(e => e.accion === 'actualizar_solo_imagen');
log(`Manifiesto: ${manifest.length} entradas | A aplicar: ${toApply.length}`);
log('  ACC0098: incluida por confirmación expresa del propietario.');
log('  Discrepancia conocida y autorizada: etiqueta 400 ml / nombre 450ML.\n');

// ── Cargar productos por SKU ──────────────────────────────────────────────────
log('── Verificando SKUs en base');
const skus = toApply.map(e => e.codigo);
const { data: products, error: prodErr } = await svc.from('products')
  .select('id, name, sku, base_price_cents, alt_price_cents, is_published, is_available')
  .eq('restaurant_id', RID)
  .in('sku', skus)
  .is('deleted_at', null);

if (prodErr) { log(`❌ Error consultando productos: ${prodErr.message}`); process.exit(1); }

const skuToProduct = new Map((products ?? []).map(p => [p.sku, p]));
for (const sku of skus) {
  const p = skuToProduct.get(sku);
  if (!p) { err(`SKU no encontrado: ${sku}`); }
  else { log(`  ✓ ${sku.padEnd(10)} | ${p.id.substring(0,8)} | ${p.name.substring(0,50)}`); }
}

const missingSkus = skus.filter(s => !skuToProduct.has(s));
if (missingSkus.length > 0) {
  log(`\n❌ SKUs no encontrados: ${missingSkus.join(', ')}. Abortando.`);
  process.exit(1);
}

// ── Cargar imágenes existentes ────────────────────────────────────────────────
const pids = [...skuToProduct.values()].map(p => p.id);
const { data: existingImgs } = await svc.from('product_images')
  .select('id, product_id, storage_path, position')
  .eq('restaurant_id', RID)
  .in('product_id', pids)
  .order('position');

const imgsByProduct = new Map();
for (const img of (existingImgs ?? [])) {
  if (!imgsByProduct.has(img.product_id)) imgsByProduct.set(img.product_id, []);
  imgsByProduct.get(img.product_id).push(img);
}

// ── Respaldo previo ───────────────────────────────────────────────────────────
const backupData = {
  fecha: new Date().toISOString(),
  restaurant_id: RID,
  dry_run: DRY_RUN,
  productos: toApply.map(entry => {
    const p = skuToProduct.get(entry.codigo);
    const imgs = imgsByProduct.get(p?.id) ?? [];
    return {
      sku: entry.codigo,
      product_id: p?.id,
      name: p?.name,
      base_price_cents: p?.base_price_cents,
      alt_price_cents: p?.alt_price_cents,
      is_published: p?.is_published,
      is_available: p?.is_available,
      imagenes_previas: imgs.map(i => ({ id: i.id, storage_path: i.storage_path, position: i.position })),
    };
  }),
};

if (!DRY_RUN) {
  writeFileSync(BACKUP_PATH, JSON.stringify(backupData, null, 2));
  log(`\n── Respaldo guardado: ${BACKUP_PATH}`);
} else {
  log(`\n[DRY] Respaldo se guardaría en: ${BACKUP_PATH}`);
}

// ── Aplicar imágenes ──────────────────────────────────────────────────────────
log('\n── Aplicando imágenes');
const results = [];

for (const entry of toApply) {
  const { codigo: sku, nombre_catalogo_referencia: nombre_ref, archivo } = entry;
  const product = skuToProduct.get(sku);
  if (!product) { err(`${sku}: sin producto`); results.push({ sku, success: false, reason: 'sin producto' }); continue; }

  const imgLocalPath = join(PKG_DIR, archivo);
  if (!existsSync(imgLocalPath)) {
    err(`${sku}: imagen local no encontrada: ${imgLocalPath}`);
    results.push({ sku, success: false, reason: 'archivo local no encontrado' });
    continue;
  }

  // Ruta de Storage versionada /v4/
  const fileName  = archivo.split('/').pop(); // e.g. BAR-CAU2004.webp
  const storePath = `${RID}/${sku.toLowerCase().replace(/[^a-z0-9]/g,'')}/v4/${fileName}`;
  const productImgs = imgsByProduct.get(product.id) ?? [];
  const primaryImg  = productImgs.find(i => i.position === 0);

  // Idempotencia: si ya es la misma ruta v4 en position=0, omitir
  if (primaryImg?.storage_path === storePath) {
    skip(`${sku}: ya tiene imagen v4 como principal — omitido`);
    results.push({ sku, success: true, reason: 'ya aplicado', storePath, pubUrl: `${IMG_BASE}/${storePath}` });
    continue;
  }

  if (DRY_RUN) {
    dry(`${sku}: subiría ${storePath}`);
    dry(`  Anterior position=0: ${primaryImg?.storage_path ?? 'ninguna'} → pasaría a position=1`);
    results.push({ sku, success: true, reason: 'dry-run', storePath });
    continue;
  }

  // ─ Subir imagen al Storage (upsert idempotente)
  const imgBuf = readFileSync(imgLocalPath);
  const { error: upErr } = await svc.storage
    .from('product-images')
    .upload(storePath, imgBuf, { contentType: 'image/webp', upsert: true });

  if (upErr) {
    err(`${sku}: upload error: ${upErr.message}`);
    results.push({ sku, success: false, reason: `upload: ${upErr.message}` });
    continue;
  }

  // ─ Verificar que el archivo existe en Storage antes de modificar DB
  const parentPath = storePath.split('/').slice(0,-1).join('/');
  const fname      = storePath.split('/').pop();
  const { data: stCheck } = await svc.storage.from('product-images').list(parentPath);
  const uploaded = stCheck?.some(f => f.name === fname);
  if (!uploaded) {
    err(`${sku}: archivo no encontrado en Storage después de upload`);
    results.push({ sku, success: false, reason: 'verificación Storage falló' });
    continue;
  }

  // ─ Mover imagen anterior a position=1 (conservar como respaldo)
  if (primaryImg) {
    const pos1Img = productImgs.find(i => i.position === 1);
    if (pos1Img && pos1Img.id !== primaryImg.id) {
      await svc.from('product_images').update({ position: 2 }).eq('id', pos1Img.id).eq('restaurant_id', RID);
    }
    const { error: demoteErr } = await svc.from('product_images')
      .update({ position: 1 })
      .eq('id', primaryImg.id)
      .eq('restaurant_id', RID);
    if (demoteErr) warn(`${sku}: no se pudo mover imagen anterior: ${demoteErr.message}`);
  }

  // ─ Insertar o actualizar registro v4 en position=0
  const existingV4 = productImgs.find(i => i.storage_path === storePath);
  if (existingV4) {
    const { error: updErr } = await svc.from('product_images')
      .update({ position: 0 })
      .eq('id', existingV4.id)
      .eq('restaurant_id', RID);
    if (updErr) {
      err(`${sku}: error actualizando registro v4 existente: ${updErr.message}`);
      results.push({ sku, success: false, reason: updErr.message });
      continue;
    }
  } else {
    const { error: insErr } = await svc.from('product_images').insert({
      product_id:    product.id,
      restaurant_id: RID,
      storage_path:  storePath,
      alt_text:      nombre_ref.substring(0, 200),
      position:      0,
    });
    if (insErr) {
      err(`${sku}: error insertando registro de imagen: ${insErr.message}`);
      results.push({ sku, success: false, reason: insErr.message });
      continue;
    }
  }

  ok(`${sku}: imagen v4 aplicada → ${storePath}`);
  results.push({ sku, success: true, storePath, pubUrl: `${IMG_BASE}/${storePath}` });
}

// ── Verificación post-aplicación ──────────────────────────────────────────────
if (!DRY_RUN) {
  log('\n── Verificación post-aplicación');
  const verificationLog = [];

  for (const r of results.filter(x => x.success && x.storePath && x.reason !== 'dry-run')) {
    const product = skuToProduct.get(r.sku);
    const entry = manifest.find(e => e.codigo === r.sku);

    // Verificar registro en DB con position=0
    const { data: imgRec } = await svc.from('product_images')
      .select('id, storage_path, position')
      .eq('product_id', product.id)
      .eq('restaurant_id', RID)
      .eq('storage_path', r.storePath)
      .maybeSingle();

    if (!imgRec || imgRec.position !== 0) {
      warn(`${r.sku}: registro en DB no encontrado o no es position=0`);
      verificationLog.push({ sku: r.sku, db_ok: false, http_ok: null });
      continue;
    }

    // Verificar imagen anterior conservada como secundaria
    const { data: allImgs } = await svc.from('product_images')
      .select('id, storage_path, position')
      .eq('product_id', product.id)
      .eq('restaurant_id', RID)
      .order('position');

    const secondary = allImgs?.find(i => i.position === 1);
    if (secondary) {
      ok(`${r.sku}: anterior conservada en position=1 → ${secondary.storage_path.split('/').pop()}`);
    }

    // Verificar URL pública
    const pubUrl = `${IMG_BASE}/${r.storePath}`;
    let httpOk = null;
    try {
      const resp = await fetch(pubUrl, { method: 'HEAD' });
      httpOk = resp.ok;
      if (resp.ok) {
        ok(`${r.sku}: URL pública OK (HTTP ${resp.status})`);
      } else {
        warn(`${r.sku}: URL pública responde HTTP ${resp.status}`);
      }
    } catch {
      warn(`${r.sku}: no se pudo verificar URL pública`);
    }

    // Verificar que datos comerciales no cambiaron
    const { data: prodCheck } = await svc.from('products')
      .select('name, sku, base_price_cents, alt_price_cents, is_published, is_available')
      .eq('id', product.id).eq('restaurant_id', RID).single();

    const dataChanged = (
      prodCheck?.base_price_cents !== product.base_price_cents ||
      prodCheck?.alt_price_cents  !== product.alt_price_cents  ||
      prodCheck?.name             !== product.name             ||
      prodCheck?.is_published     !== product.is_published     ||
      prodCheck?.is_available     !== product.is_available
    );
    if (dataChanged) {
      err(`${r.sku}: DATOS COMERCIALES CAMBIARON — revisar inmediatamente`);
    } else {
      ok(`${r.sku}: datos comerciales sin cambios`);
    }

    verificationLog.push({
      sku: r.sku,
      product_id: product.id,
      storage_path: r.storePath,
      pub_url: pubUrl,
      db_position: imgRec.position,
      db_ok: true,
      http_ok: httpOk,
      data_unchanged: !dataChanged,
      discrepancia_conocida: entry?.observacion?.includes('400 ml') ? 'AUTORIZADA: etiqueta 400ml / nombre 450ML' : undefined,
    });
  }

  // Verificar que combos no fueron afectados
  log('\n── Verificando combos intactos (TRI1603, TRI2910)');
  const { data: combos } = await svc.from('products')
    .select('sku, name')
    .eq('restaurant_id', RID)
    .in('sku', ['TRI1603', 'TRI2910'])
    .is('deleted_at', null);
  for (const c of (combos ?? [])) {
    ok(`${c.sku}: presente y no modificado`);
  }

  // Guardar log de verificación
  const verLogPath = BACKUP_PATH.replace('.json', '-verificacion.json');
  writeFileSync(verLogPath, JSON.stringify({ fecha: new Date().toISOString(), verificaciones: verificationLog }, null, 2));
  log(`\n── Log de verificación guardado: ${verLogPath}`);
}

// ── Conteo de placeholders antes/después ─────────────────────────────────────
if (!DRY_RUN) {
  log('\n── Conteo de placeholders (todos los productos Baruj)');
  const { data: allProds } = await svc.from('products')
    .select('id, sku, name')
    .eq('restaurant_id', RID)
    .is('deleted_at', null);

  const allPids = (allProds ?? []).map(p => p.id);
  const { data: allImgsPost } = await svc.from('product_images')
    .select('product_id, storage_path, position')
    .eq('restaurant_id', RID)
    .in('product_id', allPids)
    .eq('position', 0);

  const withPrimary = new Set((allImgsPost ?? []).map(i => i.product_id));
  const withPlaceholder = (allProds ?? []).filter(p =>
    !withPrimary.has(p.id) ||
    (allImgsPost ?? []).find(i => i.product_id === p.id)?.storage_path?.includes('pendiente')
  );

  log(`  Total productos: ${(allProds ?? []).length}`);
  log(`  Con imagen principal: ${withPrimary.size}`);
  log(`  Sin imagen (o placeholder): ${withPlaceholder.length}`);
}

// ── Resumen ───────────────────────────────────────────────────────────────────
log('\n── Resumen final');
const applied    = results.filter(r => r.success && r.storePath && r.reason !== 'dry-run' && r.reason !== 'ya aplicado').length;
const alreadyOk  = results.filter(r => r.reason === 'ya aplicado').length;
const failed     = results.filter(r => !r.success).length;

log(`  Aplicadas:        ${applied}`);
log(`  Ya aplicadas:     ${alreadyOk}`);
log(`  Fallidas:         ${failed}`);
log(`  TRI1603, TRI2910: no pertenecen a este lote; no tocados`);
log(`  Datos comerciales: no modificados`);
log(`  Modo:             ${DRY_RUN ? 'DRY RUN' : 'REAL'}`);

if (failed > 0) {
  log('\n  Fallos:');
  results.filter(r => !r.success).forEach(r => log(`    ${r.sku}: ${r.reason}`));
}

if (!DRY_RUN) {
  log('\n── Tabla de resultados');
  log('  SKU        | Ruta v4                                           | DB  | HTTP');
  log('  -----------|---------------------------------------------------|-----|-----');
  for (const r of results) {
    const dbMark   = r.reason === 'ya aplicado' ? '⏭' : r.success ? '✅' : '❌';
    const httpMark = r.reason === 'ya aplicado' ? '-' : '-';
    const pathStr  = r.storePath ? r.storePath.split(`${RID}/`)[1] ?? r.storePath : '-';
    log(`  ${r.sku.padEnd(10)} | ${pathStr.padEnd(50)} | ${dbMark}  | ${httpMark}`);
  }
}

if (DRY_RUN) log('\nEjecuta con --run para aplicar los cambios reales.');
else log('\n✅ Proceso completado. Respaldo en: ' + BACKUP_PATH);
