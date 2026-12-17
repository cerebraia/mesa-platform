/**
 * update-pau18k-banner-section.mjs
 *
 * Aplica los ajustes de identidad visual de PAU 18K:
 *  A) Elimina cover_path (ya no se usa personaliza-tu-pulsera.webp como portada).
 *  B) Establece header_gradient con degradado crema → beige → dorado.
 *  C) Sube guías al bucket restaurant-assets.
 *  D) Establece catalog_info_section con la sección "Personaliza tu pulsera".
 *
 * Uso:
 *   node --env-file=.env.local scripts/update-pau18k-banner-section.mjs --dry-run
 *   node --env-file=.env.local scripts/update-pau18k-banner-section.mjs --run
 */

import { createClient } from '@supabase/supabase-js';
import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DRY_RUN   = !process.argv.includes('--run');

const URL_SB  = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SVC_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL_SB || !SVC_KEY) { console.error('Faltan env vars'); process.exit(1); }

const svc  = createClient(URL_SB, SVC_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
const RID  = 'a02823ae-a54d-4115-91c6-2cb7d02c8bde';
const SLUG = 'pau18k';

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
  log(`❌ Mismatch. Abortando.`); process.exit(1);
}
ok(`${rest.name} [${rest.slug}]`);
log(DRY_RUN ? '  Modo: DRY RUN\n' : '  Modo: REAL\n');

// ── A. Gradient elegante crema/beige/dorado ──────────────────────
// Crema (#FFF5ED) arriba → beige dorado (#C9A96E) medio → dorado oscuro (#B8912A) abajo.
// El overlay rm-bh--color añade rgba(0,0,0,.18) uniforme, suficiente para legibilidad.
const GRADIENT = 'linear-gradient(to bottom, #FFF5ED 0%, #C9A96E 55%, #B8912A 100%)';

// ── B. Rutas de guías en restaurant-assets ────────────────────────
const PKG   = join(__dirname, '..', 'catalogos', 'PAU18K_Nueva_Carga', 'carpeta-2');

const GUIDE_FILES = [
  {
    src:   join(PKG, 'guias', 'personaliza-tu-pulsera.webp'),
    dest:  `${RID}/guia-personaliza-tu-pulsera.webp`,
    title: 'Personaliza tu pulsera',
  },
  {
    src:   join(PKG, 'guias', 'paleta-con-vinotinto.webp'),
    dest:  `${RID}/guia-paleta-colores.webp`,
    title: 'Paleta de colores',
  },
  {
    src:   join(PKG, 'guias', 'tamanos-balines.webp'),
    dest:  `${RID}/guia-tamanos-balines.webp`,
    title: 'Tamaños de balines',
  },
  {
    src:   join(PKG, 'guias', 'variedad-dijes.webp'),
    dest:  `${RID}/guia-variedad-dijes.webp`,
    title: 'Dijes disponibles',
  },
];

// ── C. Subir guías si no existen ─────────────────────────────────
step('C. Subiendo guías a restaurant-assets');

const uploadedGuides = {};

for (const g of GUIDE_FILES) {
  if (!existsSync(g.src)) { warn(`No encontrado: ${g.src}`); continue; }

  if (DRY_RUN) {
    dry(`Subiría "${g.title}" → restaurant-assets/${g.dest}`);
    uploadedGuides[g.title] = g.dest;
    continue;
  }

  // Check if already uploaded
  const { data: existing } = await svc.storage.from('restaurant-assets').list(RID, { search: g.dest.split('/')[1] });
  const alreadyUp = (existing ?? []).some(f => f.name === g.dest.split('/').pop());

  if (alreadyUp) {
    skip(`"${g.title}" ya existe en Storage`);
  } else {
    const buf = readFileSync(g.src);
    const { error } = await svc.storage.from('restaurant-assets')
      .upload(g.dest, buf, { contentType: 'image/webp', upsert: true });
    if (error) { warn(`Error subiendo "${g.title}": ${error.message}`); continue; }
    ok(`"${g.title}" subida`);
  }
  uploadedGuides[g.title] = g.dest;
}

// ── D. Actualizar restaurant_config ──────────────────────────────
step('D. Actualizando restaurant_config');

// The catalog_info_section — section shown after products.
// Guides are paleta, tamaños, dijes (not personaliza — that image is kept as reference,
// not shown as a guide in the section since it already carries full info in the body text).
const INFO_SECTION = {
  title: "Personaliza tu pulsera",
  body:  "Personaliza tu pulsera a tu gusto y presupuesto.\n\nEl precio varía según la cantidad y el tamaño de los balines y los herrajes elegidos.\n\nLos herrajes se trabajan solo por encargo; consulta disponibilidad y cotización por WhatsApp.",
  wa_button: true,
  guides: [
    { title: "Paleta de colores",   path: uploadedGuides["Paleta de colores"]    ?? `${RID}/guia-paleta-colores.webp` },
    { title: "Tamaños de balines",  path: uploadedGuides["Tamaños de balines"]  ?? `${RID}/guia-tamanos-balines.webp` },
    { title: "Dijes disponibles",   path: uploadedGuides["Dijes disponibles"]   ?? `${RID}/guia-variedad-dijes.webp` },
  ],
};

if (DRY_RUN) {
  dry('Actualizaría restaurant_config:');
  dry(`  cover_path       → NULL (se elimina la portada)`);
  dry(`  header_gradient  → "${GRADIENT}"`);
  dry(`  catalog_info_section → { title: "${INFO_SECTION.title}", ${INFO_SECTION.guides.length} guías }`);
} else {
  const { error } = await svc.from('restaurant_config').update({
    cover_path:           null,
    header_gradient:      GRADIENT,
    catalog_info_section: INFO_SECTION,
  }).eq('restaurant_id', RID);

  if (error) { warn(`Error actualizando config: ${error.message}`); process.exit(1); }
  ok('restaurant_config actualizado');

  // Verify
  const { data: cfg } = await svc.from('restaurant_config')
    .select('cover_path, header_gradient, catalog_info_section')
    .eq('restaurant_id', RID).maybeSingle();

  log('\n  Verificación:');
  log(`  cover_path:           ${cfg?.cover_path ?? 'null ✓'}`);
  log(`  header_gradient:      ${cfg?.header_gradient?.slice(0, 50)}…`);
  log(`  catalog_info_section: title="${cfg?.catalog_info_section?.title}" guides=${cfg?.catalog_info_section?.guides?.length}`);
}

// ── Resumen ──────────────────────────────────────────────────────
log(`
${'─'.repeat(56)}
  PAU 18K — Ajuste de identidad visual ${DRY_RUN ? '(DRY RUN)' : 'completado'}

  Banner:   degradado crema → beige → dorado (header_gradient)
            Logo y nombre conservados sobre el degradado
            Cover personaliza-tu-pulsera.webp: eliminado de portada

  Sección:  "Personaliza tu pulsera" (después de los productos)
            · Texto de personalización y herrajes por encargo
            · Guías expandibles: paleta, tamaños, dijes
            · Botón "Consultar por WhatsApp" (número de PAU 18K)

  Otras tiendas: sin cambios
${'─'.repeat(56)}`);

if (DRY_RUN) log('\n  Ejecuta con --run para aplicar.');
