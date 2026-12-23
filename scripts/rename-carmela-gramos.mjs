/**
 * rename-carmela-gramos.mjs — Incluye el contenido neto en el nombre de cada
 * producto de Aliños Carmela con peso confirmado.
 *
 * Formato: "Nombre X g"  (ej. "Orégano molido 30 g")
 *
 * Idempotente: si el nombre ya termina en " X g", lo omite.
 * No modifica CAR-003 (Semillas de Chía) ni CAR-017 (Onoto en grano)
 * porque su peso no está confirmado.
 *
 * También limpia la descripción cuando solo contenía la nota de presentación
 * (ya redundante una vez que el peso está en el nombre).
 *
 * Uso:
 *   node --env-file=.env.local scripts/rename-carmela-gramos.mjs --dry-run
 *   node --env-file=.env.local scripts/rename-carmela-gramos.mjs --run
 */
import { createClient } from '@supabase/supabase-js';

const DRY_RUN = !process.argv.includes('--run');

const URL_SB  = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SVC_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL_SB || !SVC_KEY) { console.error('Faltan vars de entorno'); process.exit(1); }

const svc = createClient(URL_SB, SVC_KEY, { auth: { autoRefreshToken: false, persistSession: false } });

const RID = 'c2b8a500-1a4d-4c12-8387-97d2b1929738';

const log  = m => process.stdout.write(m + '\n');
const ok   = m => log(`  ✅ ${m}`);
const skip = m => log(`  ⏭  ${m}`);
const dry  = m => log(`  [DRY] ${m}`);
const step = m => log(`\n── ${m}`);

log(DRY_RUN
  ? '\n╔══ DRY RUN ══════════════════════════════╗\n║ Sin cambios reales                      ║\n╚═════════════════════════════════════════╝\n'
  : '\n╔══ REAL ═════════════════════════════════╗\n║ Aplicando cambios en producción         ║\n╚═════════════════════════════════════════╝\n');

// Peso confirmado por referencia de importación.
// CAR-003 y CAR-017 no están en esta lista → se omiten.
const PESO = {
  'CAR-001': 10,  'CAR-002': 30,
  'CAR-004': 30,  'CAR-005': 10,  'CAR-006': 30,  'CAR-007': 20,
  'CAR-008': 30,  'CAR-009': 25,  'CAR-010': 15,  'CAR-011': 15,
  'CAR-012': 30,  'CAR-013': 30,  'CAR-014': 10,  'CAR-015': 30,
  'CAR-016': 60,
  'CAR-018': 15,  'CAR-019': 35,  'CAR-020': 30,  'CAR-021': 45,
  'CAR-022': 10,  'CAR-023': 15,  'CAR-024': 15,  'CAR-025': 30,
  'CAR-026': 50,  'CAR-027': 60,  'CAR-028': 10,  'CAR-029': 10,
  'CAR-030': 30,  'CAR-031': 5,   'CAR-032': 15,  'CAR-033': 120,
  'CAR-034': 120, 'CAR-035': 120, 'CAR-036': 200,
  // Nuevos productos (añadidos en setup-alinos-carmela-v2)
  'CAR-041': 500,
  'CAR-044': 50,
  'CAR-045': 50,
};

step('Renombrando productos de Aliños Carmela');

const { data: refs } = await svc
  .from('catalog_import_refs')
  .select('source_ref, product_id')
  .eq('restaurant_id', RID)
  .order('source_ref');

let updated = 0;
let skipped = 0;
let omitted = 0;

for (const { source_ref, product_id } of refs ?? []) {
  const pesoG = PESO[source_ref];

  if (!pesoG) {
    // Peso no confirmado (CAR-003, CAR-017) o referencia sin entrada → omitir
    omitted++;
    log(`  ○ ${source_ref}: sin peso confirmado — sin cambios`);
    continue;
  }

  const { data: p } = await svc.from('products')
    .select('name, description')
    .eq('id', product_id)
    .single();

  if (!p) {
    log(`  ⚠️  ${source_ref}: producto no encontrado`);
    continue;
  }

  const suffix = ` ${pesoG} g`;

  // Idempotencia: ya tiene los gramos al final → omitir
  if (p.name.endsWith(suffix)) {
    skip(`${source_ref} "${p.name}": ya incluye los gramos`);
    skipped++;
    continue;
  }

  const newName = `${p.name}${suffix}`;
  // Limpiar descripción solo si era la nota de presentación autogenerada
  // (redundante ahora que el peso está en el nombre).
  // La descripción "pendiente de confirmar" se conserva.
  const descIsRedundant = p.description != null &&
    !p.description.includes('pendiente') &&
    !p.description.includes('confirmar');
  const newDesc = descIsRedundant ? null : p.description;

  if (DRY_RUN) {
    dry(`${source_ref}: "${p.name}" → "${newName}"${descIsRedundant ? ' · descripción → null' : ''}`);
    updated++;
    continue;
  }

  const { error } = await svc.from('products')
    .update({ name: newName, description: newDesc })
    .eq('id', product_id)
    .eq('restaurant_id', RID);

  if (error) {
    log(`  ❌ ${source_ref}: ${error.message}`);
  } else {
    ok(`${source_ref}: "${newName}"`);
    updated++;
  }
}

step('Resumen');
log(`  Actualizados: ${updated}`);
log(`  Omitidos (ya tienen gramos): ${skipped}`);
log(`  Sin peso confirmado (sin cambios): ${omitted}`);
log(`  Modo: ${DRY_RUN ? 'DRY RUN' : 'REAL'}`);
if (DRY_RUN) log('\nEjecuta con --run para aplicar los cambios reales.\n');
else log('\n✅ Renombrado completado.\n');
