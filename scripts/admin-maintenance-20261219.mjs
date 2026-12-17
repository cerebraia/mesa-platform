/**
 * admin-maintenance-20261219.mjs
 *
 * Pasos:
 *   A) Respalda usuarios de prueba y tiendas soft-deleted identificadas.
 *   B) Cambia el correo del admin principal (admin@test.mesa → hola@wacatalogo.com).
 *   C) Elimina datos de prueba confirmados (soft-deleted, sin clientes reales).
 *   D) Verifica que tiendas reales no fueron afectadas.
 *
 * Uso:
 *   node --env-file=.env.local scripts/admin-maintenance-20261219.mjs --dry-run
 *   node --env-file=.env.local scripts/admin-maintenance-20261219.mjs --run
 *
 * El respaldo se guarda en docs/backup-maintenance-20261219.json
 */

import { createClient } from '@supabase/supabase-js';
import { writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DRY_RUN   = !process.argv.includes('--run');

const URL_SB  = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SVC_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL_SB || !SVC_KEY) { console.error('Faltan env vars'); process.exit(1); }

const svc = createClient(URL_SB, SVC_KEY, { auth: { autoRefreshToken: false, persistSession: false } });

const log  = m => process.stdout.write(m + '\n');
const ok   = m => log(`  ✅ ${m}`);
const warn = m => log(`  ⚠️  ${m}`);
const skip = m => log(`  ⏭  ${m}`);
const dry  = m => log(`  [DRY] ${m}`);
const step = m => log(`\n── ${m}`);

log(DRY_RUN ? '\nModo: DRY RUN\n' : '\nModo: REAL\n');

// ── Constantes ────────────────────────────────────────────────────
const ADMIN_ID     = 'c7047519-4ac3-4d96-83e4-d1323feb098b'; // admin@test.mesa
const ADMIN_EMAIL_OLD = 'admin@test.mesa';
const ADMIN_EMAIL_NEW = 'hola@wacatalogo.com';

// Tiendas de prueba confirmadas: soft-deleted, sin propietario real, sin clientes reales
// Criterios de confirmación:
//   · deleted_at IS NOT NULL (soft-deleted)
//   · sin dueño con correo de cliente real, O el dueño es una cuenta de prueba
//   · nombre/slug con prefijos test/demo/del-test

const TEST_RESTAURANT_SLUGS = [
  'restaurante-alfa',           // owner: owner-alfa@test.mesa (prueba)
  'restaurante-beta',           // owner: owner-beta@test.mesa (prueba)
  'demo-tech',                  // sin owner, nombre Demo
  'sexsite',                    // vacío, slug distinto del real sexsiteccs
  'test-lo-1794421639231',      // nombre Test-LastOwner-tmp
  'del-test-1794491701970',     // nombre Del Test, owner: del-test-a@wacatalog.internal
  'test-oo-1794512338002',      // nombre TEST OWNER OPS
  'test-new-rest-1794535003234', // nombre Test New
];

// CONSERVADOS EXPLÍCITAMENTE (no tocar):
// 'prueba-barbara'  — ambiguo, puede ser cliente real
// 'goxo-valencia'   — 16 productos, propietario real goxovalencia@gmail.com
// 'danash-shop'     — propietario real lopenene1@gmail.com (soft-deleted pero cliente)
// lanz-technology, luale-shop, fers-makeup, bade-essence, simo-store,
// sexsiteccs, ovnitech, pau18k, pimientapetshop — tiendas activas reales

// Cuentas de prueba confirmadas (correos @test.mesa / @wacatalog.internal / @t.inv)
const TEST_USER_IDS = [
  '89b5f465-b6fb-4328-a18a-b24cc49c81ee', // kitchen-alfa@test.mesa
  '38bef413-7370-4eee-a6c6-541ce63f42d1', // attention-alfa@test.mesa
  'f49fb1cb-996b-44d5-a79e-4ffbcd5c0a6f', // owner-beta@test.mesa
  '3dcc3fcf-bab9-4637-8dca-af95fe0f2652', // owner-alfa@test.mesa
  '5dc2a825-765e-423c-bd84-77f7b0ac82c2', // del-test-a@wacatalog.internal
  '31ab886b-96d3-47b0-8ed7-6cab880e3715', // other-1794512338002@t.inv
  '3e6b7286-372b-486d-88e9-0c002d744c75', // admin-new-1794535003234@t.inv
];

// ── A. RESPALDO ───────────────────────────────────────────────────
step('A. Generando respaldo');

const { data: { users: allUsers } } = await svc.auth.admin.listUsers({ perPage: 100 });
const { data: allRests } = await svc.from('restaurants')
  .select('*').in('slug', TEST_RESTAURANT_SLUGS);
const { data: allAdmins } = await svc.from('platform_admins').select('*');

const backup = {
  _meta: {
    created_at: new Date().toISOString(),
    purpose: 'Pre-maintenance backup before email change and test data cleanup',
    admin_email_change: `${ADMIN_EMAIL_OLD} → ${ADMIN_EMAIL_NEW}`,
  },
  platform_admins: allAdmins,
  test_users: allUsers.filter(u => TEST_USER_IDS.includes(u.id))
    .map(u => ({ id: u.id, email: u.email, created_at: u.created_at })),
  test_restaurants: allRests,
};

const backupPath = join(__dirname, '..', 'docs', 'backup-maintenance-20261219.json');

if (!DRY_RUN) {
  writeFileSync(backupPath, JSON.stringify(backup, null, 2));
  ok(`Respaldo guardado en docs/backup-maintenance-20261219.json`);
  log(`  Contiene: ${backup.test_users.length} usuarios, ${backup.test_restaurants?.length ?? 0} tiendas`);
} else {
  dry(`Guardaría respaldo en docs/backup-maintenance-20261219.json`);
  dry(`  ${backup.test_users.length} usuarios, ${backup.test_restaurants?.length ?? 0} tiendas`);
}

// ── B. CAMBIO DE CORREO DEL ADMIN ────────────────────────────────
step('B. Cambio de correo: admin@test.mesa → hola@wacatalogo.com');

// Verify admin exists and has the expected email
const adminUser = allUsers.find(u => u.id === ADMIN_ID);
if (!adminUser) { log('❌ Admin no encontrado por ID. Abortando.'); process.exit(1); }
log(`  Usuario actual: ${adminUser.email} (ID: ${ADMIN_ID})`);

if (adminUser.email === ADMIN_EMAIL_NEW) {
  skip('El correo ya es hola@wacatalogo.com');
} else if (adminUser.email !== ADMIN_EMAIL_OLD) {
  warn(`El correo actual es "${adminUser.email}", no "${ADMIN_EMAIL_OLD}". Revisar antes de continuar.`);
} else {
  // Check target email not already taken
  const existing = allUsers.find(u => u.email === ADMIN_EMAIL_NEW);
  if (existing) {
    warn(`hola@wacatalogo.com ya existe como cuenta separada (${existing.id}). No se sobrescribirá.`);
    warn('Pasos manuales: verificar si esa cuenta es válida antes de proceder.');
  } else {
    if (DRY_RUN) {
      dry(`updateUserById(${ADMIN_ID}, { email: 'hola@wacatalogo.com' })`);
    } else {
      const { data: updated, error } = await svc.auth.admin.updateUserById(ADMIN_ID, {
        email: ADMIN_EMAIL_NEW,
        email_confirm: true,   // confirm immediately — no email verification step needed for admin
      });
      if (error) {
        warn(`Error cambiando correo: ${error.message}`);
      } else {
        ok(`Correo actualizado: ${updated.user.email}`);
        log('  El cambio aplica inmediatamente. El login debe funcionar con hola@wacatalogo.com.');
        log('  NOTA: Supabase puede enviar un correo de confirmación al nuevo correo;');
        log('  si email_confirm:true lo suprime en entornos con confirmación desactivada.');
      }
    }
  }
}

// Verify admin is still platform_admin
const adminRow = allAdmins.find(a => a.user_id === ADMIN_ID);
log(`  platform_admins row: ${adminRow ? 'presente ✓' : '⚠️ NO ENCONTRADO'}`);

// ── C. ELIMINACIÓN DE DATOS DE PRUEBA ────────────────────────────
step('C. Eliminando datos de prueba confirmados');

// C1. Tiendas de prueba — hard delete (ya están soft-deleted)
// Order: productos → imágenes → members → config → subscriptions → restaurant
for (const slug of TEST_RESTAURANT_SLUGS) {
  const rest = allRests?.find(r => r.slug === slug);
  if (!rest) { skip(`${slug}: no encontrado en DB`); continue; }
  if (!rest.deleted_at) {
    warn(`${slug}: NO está soft-deleted. Conservando por seguridad.`);
    continue;
  }

  if (DRY_RUN) {
    dry(`Hard-delete "${rest.name}" (${slug}) — deleted_at: ${rest.deleted_at?.slice(0,10)}`);
    continue;
  }

  // Delete in dependency order
  const rid = rest.id;
  await svc.from('product_images').delete().eq('restaurant_id', rid);
  await svc.from('product_variants').delete().eq('restaurant_id', rid);
  await svc.from('option_groups').delete().eq('restaurant_id', rid);
  await svc.from('products').delete().eq('restaurant_id', rid);
  await svc.from('categories').delete().eq('restaurant_id', rid);
  await svc.from('restaurant_members').delete().eq('restaurant_id', rid);
  await svc.from('restaurant_config').delete().eq('restaurant_id', rid);
  await svc.from('subscriptions').delete().eq('restaurant_id', rid);
  await svc.from('catalog_import_refs').delete().eq('restaurant_id', rid);
  await svc.from('catalog_sessions').delete().eq('restaurant_id', rid);
  const { error } = await svc.from('restaurants').delete().eq('id', rid);
  if (error) warn(`${slug}: error eliminando — ${error.message}`);
  else ok(`"${rest.name}" (${slug}) eliminada`);
}

// C2. Cuentas de prueba — solo si no tienen tiendas activas reales
step('C2. Eliminando cuentas de prueba');

for (const uid of TEST_USER_IDS) {
  const u = allUsers.find(u => u.id === uid);
  if (!u) { skip(`${uid}: no encontrado`); continue; }

  // Check for real restaurant memberships (outside the test slugs being deleted)
  const { data: memberships } = await svc.from('restaurant_members')
    .select('restaurant_id').eq('user_id', uid);
  const { data: activeRests } = memberships?.length
    ? await svc.from('restaurants').select('slug,name')
        .in('id', memberships.map(m => m.restaurant_id))
        .is('deleted_at', null)
    : { data: [] };

  if (activeRests?.length) {
    warn(`${u.email}: tiene membresía en tiendas activas (${activeRests.map(r=>r.slug).join(', ')}). Conservando.`);
    continue;
  }

  if (DRY_RUN) {
    dry(`deleteUser(${u.email})`);
    continue;
  }

  const { error } = await svc.auth.admin.deleteUser(uid);
  if (error) warn(`${u.email}: ${error.message}`);
  else ok(`Usuario de prueba eliminado: ${u.email}`);
}

// ── D. VERIFICACIÓN FINAL ─────────────────────────────────────────
step('D. Verificación final');

if (!DRY_RUN) {
  // Admin email
  const { data: { user: adminCheck } } = await svc.auth.admin.getUserById(ADMIN_ID);
  log(`  Admin email actual: ${adminCheck?.email}`);
  log(`  Admin en platform_admins: ${!!allAdmins.find(a=>a.user_id===ADMIN_ID)} ✓`);

  // Real stores untouched
  const REAL_SLUGS = ['lanz-technology','luale-shop','fers-makeup','bade-essence',
                      'simo-store','danash-shop','sexsiteccs','ovnitech','pau18k','pimientapetshop'];
  for (const slug of REAL_SLUGS) {
    const { data: r } = await svc.from('restaurants').select('name,status,deleted_at')
      .eq('slug', slug).maybeSingle();
    if (r) log(`  ${slug}: ${r.status}${r.deleted_at ? ' (soft-deleted)' : ''} ✓`);
    else warn(`  ${slug}: NO encontrado`);
  }

  // Remaining users
  const { data: { users: remaining } } = await svc.auth.admin.listUsers({ perPage: 100 });
  log(`\n  Usuarios restantes: ${remaining.length}`);
  remaining.forEach(u => log(`    ${u.email}`));
}

log(`
${'─'.repeat(56)}
  Mantenimiento ${DRY_RUN ? '— SIMULACIÓN' : '— COMPLETADO'}
${'─'.repeat(56)}`);

if (DRY_RUN) log('\n  Ejecuta con --run para aplicar.');
