/**
 * update-pimienta-covers-guide.mjs
 *
 * Cambios:
 *  A) Portadas: Roxi (pechera + combo) → morado como pos 0
 *  B) Sube guía de tallas táctica y la registra en product_images
 *     para "Pechera táctica" y "Combo pechera táctica + correa paseadora"
 *  C) Añade "Disponible en varios colores." al inicio de las descripciones
 *     de los productos con 4+ colores (Roxi pechera, Roxi combo, Táctica, Táctica combo)
 *
 * Uso:
 *   node --env-file=.env.local scripts/update-pimienta-covers-guide.mjs --dry-run
 *   node --env-file=.env.local scripts/update-pimienta-covers-guide.mjs
 */

import { createClient } from '@supabase/supabase-js';
import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname  = dirname(__filename);
const DRY_RUN    = process.argv.includes('--dry-run');

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !SERVICE_KEY) { console.error('Faltan env vars'); process.exit(1); }

const svc  = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
const SLUG = 'pimientapetshop';
const GUIDE_SRC = process.env.HOME
  ? join(process.env.HOME, 'Downloads', 'Tabla_Tactico_1080x1080.png')
  : join(__dirname, '..', '..', '..', '..', 'Downloads', 'Tabla_Tactico_1080x1080.png');

const log  = m => process.stdout.write(m + '\n');
const ok   = m => log(`  ✅ ${m}`);
const warn = m => log(`  ⚠️  ${m}`);
const skip = m => log(`  ⏭  ${m}`);
const dry  = m => log(`  [DRY] ${m}`);
const step = m => log(`\n── ${m}`);

// ── 0. Restaurante ───────────────────────────────────────────────
step('Verificando restaurante');
const { data: rest } = await svc.from('restaurants').select('id,name,status').eq('slug', SLUG).maybeSingle();
if (!rest) { log('❌ Restaurante no encontrado'); process.exit(1); }
log(`  ${rest.name} (${rest.id}) [${rest.status}]`);

// ── 1. Productos ─────────────────────────────────────────────────
step('Cargando productos');
const { data: prods } = await svc.from('products')
  .select('id,name,description,base_price_cents')
  .eq('restaurant_id', rest.id)
  .is('deleted_at', null);

const byName = name => prods.find(p => p.name === name);
const roxiPechera  = byName('Pechera Roxi');
const roxiCombo    = byName('Combo pechera + correa Roxi');
const tacticaPech  = byName('Pechera táctica');
const tacticaCombo = byName('Combo pechera táctica + correa paseadora');
const collarCorrea = byName('Conjunto collar y correa');

for (const [label, prod] of [
  ['Pechera Roxi', roxiPechera],
  ['Combo Roxi', roxiCombo],
  ['Pechera táctica', tacticaPech],
  ['Combo táctica', tacticaCombo],
  ['Conjunto collar y correa', collarCorrea],
]) {
  if (!prod) warn(`No encontrado: ${label}`);
  else log(`  OK: ${prod.name} (${prod.id})`);
}

// ── 2. Portadas: Roxi → morado como pos 0 ────────────────────────
step('A) Reordenando portadas de Roxi (morado → pos 0)');

async function reorderCover(prod, moradoAltPattern, oldOrder) {
  if (!prod) { warn('Producto no existe, omitido'); return; }

  const { data: imgs } = await svc.from('product_images')
    .select('id,alt_text,position,storage_path')
    .eq('product_id', prod.id)
    .order('position');

  const morado = imgs.find(i => i.alt_text?.toLowerCase().includes(moradoAltPattern));
  if (!morado) { warn(`No se encontró imagen con "${moradoAltPattern}" en ${prod.name}`); return; }

  if (morado.position === 0) { skip(`${prod.name}: morado ya es portada`); return; }

  if (DRY_RUN) {
    dry(`${prod.name}: morado (${morado.id}) pasaría de pos ${morado.position} a 0`);
    return;
  }

  // Assign new positions matching oldOrder (name pattern → new position)
  for (const { pat, pos } of oldOrder) {
    const img = imgs.find(i => i.alt_text?.toLowerCase().includes(pat));
    if (img) {
      await svc.from('product_images').update({ position: pos }).eq('id', img.id);
    }
  }
  ok(`${prod.name}: portada actualizada a morado`);
}

await reorderCover(roxiPechera, 'morado', [
  { pat: 'morado', pos: 0 },
  { pat: 'rosado', pos: 1 },
  { pat: 'menta',  pos: 2 },
  { pat: 'beige',  pos: 3 },
  { pat: 'azul',   pos: 4 },
  { pat: 'negro',  pos: 5 },
]);

await reorderCover(roxiCombo, 'morado', [
  { pat: 'morado', pos: 0 },
  { pat: 'rosado', pos: 1 },
  { pat: 'beige',  pos: 2 },
  { pat: 'negro',  pos: 3 },
]);

// ── 3. Verificar portada táctica (ya es fucsia/rosado) ───────────
step('B) Verificando portada táctica');
for (const prod of [tacticaPech, tacticaCombo]) {
  if (!prod) continue;
  const { data: imgs } = await svc.from('product_images')
    .select('alt_text,position').eq('product_id', prod.id).order('position').limit(1);
  const cover = imgs?.[0];
  log(`  ${prod.name}: portada actual = "${cover?.alt_text}" (pos ${cover?.position})`);
  if (cover?.alt_text?.toLowerCase().includes('rosado')) ok('Portada fucsia (rosado) confirmada ✓');
}

// ── 4. Subir guía de tallas ──────────────────────────────────────
step('C) Guía de tallas — subir imagen');

if (!existsSync(GUIDE_SRC)) {
  warn(`No se encontró el archivo: ${GUIDE_SRC}`);
  warn('Ruta esperada: ~/Downloads/Tabla_Tactico_1080x1080.png');
} else {
  const fileData  = readFileSync(GUIDE_SRC);
  const timestamp = Date.now();
  const storePath = `pimienta-guides/tactico-guia-tallas-${timestamp}.png`;

  if (DRY_RUN) {
    dry(`Subiría guía a product-images/${storePath}`);
  } else {
    const { error: upErr } = await svc.storage
      .from('product-images')
      .upload(storePath, fileData, { contentType: 'image/png', upsert: false });

    if (upErr) {
      warn(`Error subiendo guía: ${upErr.message}`);
    } else {
      ok(`Imagen subida: product-images/${storePath}`);

      // Registrar en product_images para Pechera táctica y Combo táctica
      for (const prod of [tacticaPech, tacticaCombo]) {
        if (!prod) continue;

        // Comprobar si ya existe una guía registrada
        const { data: existing } = await svc.from('product_images')
          .select('id').eq('product_id', prod.id)
          .ilike('alt_text', 'Guía de tallas%')
          .maybeSingle();

        if (existing) {
          skip(`${prod.name}: guía de tallas ya registrada (${existing.id})`);
          continue;
        }

        const { error: imgErr } = await svc.from('product_images').insert({
          product_id:   prod.id,
          restaurant_id: rest.id,
          storage_path: storePath,
          alt_text:     'Guía de tallas — Pechera Táctica',
          position:     10,
        });

        if (imgErr) warn(`${prod.name}: error registrando guía — ${imgErr.message}`);
        else ok(`${prod.name}: guía de tallas registrada (pos 10)`);
      }
    }
  }
}

// ── 5. Descripciones: añadir "Disponible en varios colores" ─────
step('D) Actualizando descripciones');

async function prependColores(prod, currentDesc) {
  if (!prod) return;
  const prefix = 'Disponible en varios colores. ';
  if (currentDesc?.startsWith(prefix)) { skip(`${prod.name}: ya tiene el prefijo`); return; }
  const newDesc = prefix + (currentDesc ?? '').trim();
  if (DRY_RUN) { dry(`${prod.name}: \n  ${newDesc.substring(0, 100)}`); return; }
  const { error } = await svc.from('products').update({ description: newDesc }).eq('id', prod.id);
  if (error) warn(`${prod.name}: error actualizando descripción — ${error.message}`);
  else ok(`${prod.name}: descripción actualizada`);
}

await prependColores(roxiPechera,  roxiPechera?.description);
await prependColores(roxiCombo,    roxiCombo?.description);
await prependColores(tacticaPech,  tacticaPech?.description);
await prependColores(tacticaCombo, tacticaCombo?.description);
// Conjunto collar y correa: solo 1 color → no se toca

// ── 6. Correa individual: informar faltante ──────────────────────
step('E) Correa individual — verificación');
const correasExist = prods.filter(p =>
  p.name.toLowerCase().includes('correa') &&
  !p.name.toLowerCase().includes('combo') &&
  !p.name.toLowerCase().includes('conjunto') &&
  !p.name.toLowerCase().includes('collar')
);
if (correasExist.length > 0) {
  log(`  Correas individuales encontradas:`);
  correasExist.forEach(p => log(`    - ${p.name} $${p.base_price_cents / 100}`));
} else {
  warn('No existe un producto de correa individual en el catálogo.');
  warn('FALTANTE: foto de la correa sola, nombre, descripción y colores disponibles.');
  warn('Precio confirmado por el cliente: $10.');
}

// ── 7. Táctico Seal: verificación ────────────────────────────────
step('F) Táctico Seal — verificación');
const sealExists = prods.find(p => p.name.toLowerCase().includes('seal'));
if (sealExists) {
  ok(`Seal encontrado: ${sealExists.name}`);
} else {
  warn('No existe ningún producto "Táctico Seal" en el catálogo.');
  warn('FALTANTE: imágenes, nombre, precio, tallas y descripción del modelo Seal.');
  warn('No se puede asignar portada ni colores sin los archivos originales.');
}

log('\n── RESUMEN ──────────────────────────────────────────────────');
log(DRY_RUN ? '  [DRY RUN] Sin cambios reales aplicados' : '  Cambios aplicados en producción');
