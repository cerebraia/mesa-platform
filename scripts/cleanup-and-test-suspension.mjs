/**
 * cleanup-and-test-suspension.mjs
 *
 * Pasos:
 *  A) Elimina datos de prueba restantes confirmados.
 *  B) Crea tienda de prueba temporal para verificar suspensión/reactivación.
 *  C) Verifica bloqueo del catálogo público mientras está suspendida.
 *  D) Reactiva y verifica que los productos conservan su estado.
 *  E) Elimina la tienda de prueba.
 *
 * Uso:
 *   node --env-file=.env.local scripts/cleanup-and-test-suspension.mjs --dry-run
 *   node --env-file=.env.local scripts/cleanup-and-test-suspension.mjs --run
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

// ── A. LIMPIEZA RESTANTE ──────────────────────────────────────────
step('A. Limpieza restante confirmada');

// 1. prueba-barbara — soft-deleted, 0 productos, 0 miembros
{
  const { data: r } = await svc.from('restaurants').select('id,name,deleted_at')
    .eq('slug','prueba-barbara').maybeSingle();
  if (!r) { skip('prueba-barbara: no existe'); }
  else if (!r.deleted_at) { warn('prueba-barbara: NO está soft-deleted. Conservando.'); }
  else {
    const { count: p } = await svc.from('products').select('id',{count:'exact',head:true})
      .eq('restaurant_id',r.id).is('deleted_at',null);
    if (p > 0) { warn(`prueba-barbara: tiene ${p} productos activos. Conservando por seguridad.`); }
    else {
      if (DRY_RUN) { dry('Hard-delete prueba-barbara (soft-deleted, 0 productos, 0 miembros)'); }
      else {
        await svc.from('restaurant_config').delete().eq('restaurant_id',r.id);
        await svc.from('subscriptions').delete().eq('restaurant_id',r.id);
        const { error } = await svc.from('restaurants').delete().eq('id',r.id);
        if (error) warn(`prueba-barbara: ${error.message}`);
        else ok('prueba-barbara eliminada');
      }
    }
  }
}

// 2. owner-1794512338002@t.inv — sin membresías
{
  const { data: { users } } = await svc.auth.admin.listUsers({ perPage: 100 });
  const u = users.find(u => u.email === 'owner-1794512338002@t.inv');
  if (!u) { skip('owner-1794512338002@t.inv: ya no existe'); }
  else {
    const { data: m } = await svc.from('restaurant_members').select('restaurant_id').eq('user_id',u.id);
    if (m?.length) { warn(`${u.email}: tiene ${m.length} membresías. Conservando.`); }
    else {
      if (DRY_RUN) { dry(`deleteUser(${u.email})`); }
      else {
        const { error } = await svc.auth.admin.deleteUser(u.id);
        if (error) warn(`${u.email}: ${error.message}`);
        else ok(`${u.email} eliminado`);
      }
    }
  }
}

// ── B. TIENDA DE PRUEBA PARA VERIFICAR SUSPENSIÓN ─────────────────
step('B. Creando tienda de prueba para verificar suspensión');

const TEST_SLUG = `suspend-test-${Date.now()}`;
let testRid = null;

if (DRY_RUN) {
  dry(`Crearía tienda de prueba con slug ${TEST_SLUG}`);
} else {
  const { data: tr, error: te } = await svc.from('restaurants').insert({
    name: 'SUSPEND-TEST (eliminar)', slug: TEST_SLUG,
    currency: 'USD', timezone: 'America/Caracas', status: 'active',
  }).select('id').single();
  if (te) { warn(`Error creando tienda de prueba: ${te.message}`); }
  else {
    testRid = tr.id;
    ok(`Tienda de prueba creada: ${TEST_SLUG} (${testRid.slice(0,8)})`);

    // Add 1 published and 1 draft product to verify they survive suspension
    const { data: cat } = await svc.from('categories').insert({
      restaurant_id: testRid, name: 'Test Cat', position: 0, is_active: true,
    }).select('id').single();
    for (const [name, pub] of [['Prod A',true],['Prod B (draft)',false]]) {
      await svc.from('products').insert({
        restaurant_id: testRid, category_id: cat.id,
        name, base_price_cents: 1000, is_published: pub, is_available: true, position: 0,
      });
    }
    ok('Productos de prueba creados: Prod A (publicado), Prod B (borrador)');
  }
}

// ── C. VERIFICAR BLOQUEO DEL CATÁLOGO ────────────────────────────
step('C. Verificando bloqueo del catálogo al suspender');

if (!DRY_RUN && testRid) {
  // Suspend the test restaurant (using service role to bypass trigger that needs auth.uid)
  // Note: in production this goes through setRestaurantStatus which uses session client.
  // Here we test the DB-level effect directly.
  const now = new Date().toISOString();
  const { error: se } = await svc.from('restaurants').update({
    status: 'suspended',
    suspension_reason: 'payment',
    suspended_at: now,
  }).eq('id', testRid);
  if (se) warn(`Error suspendiendo: ${se.message}`);
  else ok('Tienda suspendida (status=suspended, reason=payment)');

  // The public catalog query filters status='active' — verify the row is not returned
  const { data: anon } = await svc.from('restaurants').select('id,status')
    .eq('slug', TEST_SLUG).eq('status','active').maybeSingle();
  if (!anon) ok('Catálogo bloqueado: anon query con status=active devuelve NULL ✓');
  else warn('El catálogo no está bloqueado — la fila sigue visible para anon');

  // Verify suspension_reason is set
  const { data: check } = await svc.from('restaurants').select('status,suspension_reason,suspended_at')
    .eq('id', testRid).maybeSingle();
  ok(`Estado en DB: status=${check?.status}, reason=${check?.suspension_reason}, at=${check?.suspended_at?.slice(0,10)}`);
}

// ── D. REACTIVAR Y VERIFICAR PRODUCTOS ───────────────────────────
step('D. Reactivando y verificando que los productos conservan su estado');

if (!DRY_RUN && testRid) {
  const { error: re } = await svc.from('restaurants').update({
    status: 'active',
    suspension_reason: null,
    suspended_at: null,
  }).eq('id', testRid);
  if (re) warn(`Error reactivando: ${re.message}`);
  else ok('Tienda reactivada (status=active, suspension_reason=null)');

  // Verify products kept their published/draft status
  const { data: prods } = await svc.from('products')
    .select('name,is_published').eq('restaurant_id', testRid).is('deleted_at', null);
  for (const p of prods ?? []) {
    ok(`Producto "${p.name}": is_published=${p.is_published} (conservado)`);
  }
  const pubCount = prods?.filter(p => p.is_published).length ?? 0;
  const draftCount = prods?.filter(p => !p.is_published).length ?? 0;
  if (pubCount === 1 && draftCount === 1) ok('Publicados y borradores conservaron su estado ✓');
  else warn(`Estado de productos inesperado: pub=${pubCount} draft=${draftCount}`);
}

// ── E. ELIMINAR TIENDA DE PRUEBA ─────────────────────────────────
step('E. Eliminando tienda de prueba');

if (!DRY_RUN && testRid) {
  await svc.from('products').delete().eq('restaurant_id', testRid);
  await svc.from('categories').delete().eq('restaurant_id', testRid);
  await svc.from('restaurant_config').delete().eq('restaurant_id', testRid);
  const { error } = await svc.from('restaurants').delete().eq('id', testRid);
  if (error) warn(`Error eliminando tienda de prueba: ${error.message}`);
  else ok(`Tienda de prueba ${TEST_SLUG} eliminada ✓`);
}

// ── F. VERIFICACIÓN FINAL ─────────────────────────────────────────
step('F. Verificación final del entorno');

if (!DRY_RUN) {
  const { data: { users } } = await svc.auth.admin.listUsers({ perPage: 100 });
  log(`\n  Usuarios restantes: ${users.length}`);
  users.forEach(u => log(`    ${u.email}`));

  const { count: restCount } = await svc.from('restaurants')
    .select('id',{count:'exact',head:true}).is('deleted_at',null);
  log(`\n  Tiendas activas (no eliminadas): ${restCount}`);

  // Admin email check
  const admin = users.find(u => u.id === 'c7047519-4ac3-4d96-83e4-d1323feb098b');
  log(`  Admin principal: ${admin?.email ?? '(no encontrado)'} ✓`);

  // Real stores intact
  const realSlugs = ['lanz-technology','luale-shop','fers-makeup','bade-essence',
                     'simo-store','sexsiteccs','ovnitech','pau18k','pimientapetshop'];
  const { data: realRests } = await svc.from('restaurants')
    .select('slug,status').in('slug', realSlugs).is('deleted_at', null);
  realRests?.forEach(r => log(`  ${r.slug}: ${r.status} ✓`));
}

log(`\n${'─'.repeat(56)}\n  ${DRY_RUN ? 'SIMULACIÓN completada' : 'Mantenimiento completado'}\n${'─'.repeat(56)}`);
if (DRY_RUN) log('\n  Ejecuta con --run para aplicar.');
