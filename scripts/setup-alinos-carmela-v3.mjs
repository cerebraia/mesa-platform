/**
 * setup-alinos-carmela-v3.mjs — Ajustes de precios e imagen, diciembre 2026.
 *
 * Cambios aplicados por este script:
 *   · CAR-036 · Aliño preparado 200 g   — precio 130 → 85 c (base + variante)
 *   · CAR-046 · Aliño Preparado Ahumado 90 g — crear con 130 c + foto real
 *   · CAR-045 · Pasta de ajo Carmela 50 g    — foto actualizada (precio 53 c sin cambio)
 *
 * Idempotente: compara valores actuales antes de escribir; una segunda
 * ejecución no duplica productos ni imágenes ni sobreescribe innecesariamente.
 *
 * Carrito (whatsapp_simple): unitPriceCents se captura en cliente al agregar
 * al carrito y se persiste en localStorage. No hay revalidación en servidor
 * para este modo. Clientes con sesión ya abierta deben recargar la página
 * para ver el precio corregido de CAR-036.
 *
 * Uso:
 *   node --env-file=.env.local scripts/setup-alinos-carmela-v3.mjs --dry-run
 *   node --env-file=.env.local scripts/setup-alinos-carmela-v3.mjs --run
 */
import { createClient }             from '@supabase/supabase-js';
import { readFileSync, existsSync } from 'fs';
import { join, dirname }            from 'path';
import { fileURLToPath }            from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DRY_RUN   = !process.argv.includes('--run');

const URL_SB  = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SVC_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL_SB || !SVC_KEY) {
  console.error('❌ Faltan NEXT_PUBLIC_SUPABASE_URL y/o SUPABASE_SERVICE_ROLE_KEY');
  process.exit(1);
}

const svc = createClient(URL_SB, SVC_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const RID        = 'c2b8a500-1a4d-4c12-8387-97d2b1929738';  // Aliños Carmela
const CAT_ESP    = 'b293f889-bdc0-4136-8b69-6b9e0ae555c1';  // Especias y condimentos
const PKG_DIR    = join(__dirname, '..', 'catalogos', 'Alinos_Carmela_Completo');
const IMGS_DIR   = join(PKG_DIR, 'imagenes', 'productos');

const log  = m => process.stdout.write(m + '\n');
const ok   = m => log(`  ✅ ${m}`);
const warn = m => log(`  ⚠️  ${m}`);
const skip = m => log(`  ⏭  ${m}`);
const dry  = m => log(`  [DRY] ${m}`);
const step = m => log(`\n── ${m}`);

log(DRY_RUN
  ? '\n╔══ DRY RUN ══════════════════════════════╗\n║ Sin cambios reales                      ║\n╚═════════════════════════════════════════╝\n'
  : '\n╔══ REAL ═════════════════════════════════╗\n║ Aplicando cambios en producción         ║\n╚═════════════════════════════════════════╝\n');

// ── 0. Verificar restaurante ─────────────────────────────────────
step('0. Restaurante');
const { data: rest } = await svc.from('restaurants')
  .select('id, name, slug, status').eq('id', RID).single();
if (!rest) { log('❌ Restaurante no encontrado'); process.exit(1); }
log(`  "${rest.name}" (${rest.slug}) — ${rest.status}`);

// ── 1. CAR-036 · Aliño preparado 200 g — corregir precio 130 → 85 ─
step('1. CAR-036 · Aliño preparado 200 g — precio 130 → 85 c');

const PID_036 = '392b9275-dcc6-46f8-ba34-4f8d82dcd52d';
const VID_036 = '45e92311-08ff-4bf5-b10e-e94ac365bfa1';
const NEW_PRICE_036 = 85;

const { data: p036 } = await svc.from('products')
  .select('base_price_cents, is_published').eq('id', PID_036).single();
const { data: v036 } = await svc.from('product_variants')
  .select('price_cents').eq('id', VID_036).single();

if (p036.base_price_cents === NEW_PRICE_036 && v036.price_cents === NEW_PRICE_036) {
  skip(`Precio ya es ${NEW_PRICE_036} c en base y variante — sin cambio`);
} else {
  log(`  Precio actual: base=${p036.base_price_cents} c, variante=${v036.price_cents} c → ${NEW_PRICE_036} c`);
  if (DRY_RUN) {
    dry(`Actualizaría base_price_cents y variante a ${NEW_PRICE_036} c`);
  } else {
    const { error: ea } = await svc.from('products')
      .update({ base_price_cents: NEW_PRICE_036 }).eq('id', PID_036).eq('restaurant_id', RID);
    if (ea) warn(`base_price_cents: ${ea.message}`); else ok(`base_price_cents → ${NEW_PRICE_036}`);

    const { error: eb } = await svc.from('product_variants')
      .update({ price_cents: NEW_PRICE_036 }).eq('id', VID_036);
    if (eb) warn(`variante: ${eb.message}`); else ok(`variante 200 g → ${NEW_PRICE_036} c`);
  }
}

// ── 2. CAR-046 · Aliño Preparado Ahumado 90 g — crear si no existe ─
step('2. CAR-046 · Aliño Preparado Ahumado 90 g — crear con 130 c');

const { data: ref046 } = await svc.from('catalog_import_refs')
  .select('product_id').eq('restaurant_id', RID).eq('source_ref', 'CAR-046').maybeSingle();

let pid046 = ref046?.product_id ?? null;

if (pid046) {
  skip(`CAR-046 ya existe (${pid046}) — verificando precio e imagen`);

  // Verificar precio
  const { data: p046 } = await svc.from('products')
    .select('base_price_cents').eq('id', pid046).single();
  const { data: vv046 } = await svc.from('product_variants')
    .select('id, price_cents').eq('product_id', pid046);

  if (p046.base_price_cents !== 130) {
    if (DRY_RUN) dry(`Corrigiría base_price_cents ${p046.base_price_cents} → 130`);
    else {
      await svc.from('products').update({ base_price_cents: 130 }).eq('id', pid046).eq('restaurant_id', RID);
      ok('base_price_cents corregido a 130');
    }
  } else {
    skip(`base_price_cents ya es 130 c`);
  }

  if (vv046?.length && vv046[0].price_cents !== 130) {
    if (DRY_RUN) dry(`Corrigiría variante ${vv046[0].price_cents} → 130`);
    else {
      await svc.from('product_variants').update({ price_cents: 130 }).eq('id', vv046[0].id);
      ok('variante 90 g corregida a 130 c');
    }
  } else if (vv046?.length) {
    skip(`variante 90 g ya es 130 c`);
  }
} else {
  if (DRY_RUN) {
    dry(`Crearía "Aliño Preparado Ahumado 90 g" (CAR-046) a 130 c, is_published=false`);
    pid046 = 'dry-pid-046';
  } else {
    const { data: prod, error } = await svc.rpc('upsert_product_admin', {
      p_restaurant_id: RID,
      p_product: {
        category_id:      CAT_ESP,
        name:             'Aliño Preparado Ahumado 90 g',
        description:      null,
        base_price_cents: 130,
        is_available:     true,
        is_published:     false,
        image_fit:        'contain',
      },
      p_variants:      [{ name: '90 g', price_cents: 130, is_available: true, position: 0 }],
      p_option_groups: [],
    });
    if (error) { warn(`crear CAR-046: ${error.message}`); }
    else {
      pid046 = prod;
      ok(`Producto creado: CAR-046 (${pid046})`);
      await svc.from('catalog_import_refs').insert({
        restaurant_id: RID, product_id: pid046,
        source_ref: 'CAR-046', batch_key: 'carmela-v3-2026-12',
      }).then(({ error: re }) => {
        if (re && !re.message.includes('duplicate')) warn(`import_ref: ${re.message}`);
        else ok('catalog_import_refs: CAR-046');
      });
    }
  }
}

// Imagen de Ahumado — WebP 1080×1080 sobre fondo blanco (actualizado dic-26)
const imgAhumado    = join(IMGS_DIR, 'CAR-046-02.webp');
const storeAhumado  = `${RID}/car-046/alino-ahumado-carmela-02.webp`;

if (!existsSync(imgAhumado)) {
  warn(`Imagen no encontrada: ${imgAhumado}`);
} else {
  const { data: existImg } = await svc.from('product_images')
    .select('id, storage_path').eq('product_id', pid046).eq('position', 0).maybeSingle();

  if (existImg?.storage_path === storeAhumado) {
    skip(`Imagen CAR-046 ya apunta a ${storeAhumado.split('/').pop()}`);
  } else if (DRY_RUN) {
    dry(`Subiría/actualizaría imagen a product-images/${storeAhumado}`);
  } else {
    const buf = readFileSync(imgAhumado);
    const { error: eu } = await svc.storage.from('product-images')
      .upload(storeAhumado, buf, { contentType: 'image/webp', upsert: true });
    if (eu) { warn(`upload ahumado: ${eu.message}`); }
    else if (existImg) {
      const { error: eu2 } = await svc.from('product_images')
        .update({ storage_path: storeAhumado, alt_text: 'Aliño Preparado Ahumado 90 g' })
        .eq('id', existImg.id);
      if (eu2) warn(`img_record update: ${eu2.message}`);
      else ok(`Imagen actualizada → ${storeAhumado.split('/').pop()}`);
    } else {
      const { error: ei } = await svc.from('product_images').insert({
        product_id: pid046, restaurant_id: RID,
        storage_path: storeAhumado, alt_text: 'Aliño Preparado Ahumado 90 g', position: 0,
      });
      if (ei && !ei.message.includes('duplicate')) warn(`img_record: ${ei.message}`);
      else ok(`Imagen subida: ${storeAhumado}`);
    }
  }
}

// ── 3. CAR-045 · Pasta de ajo Carmela 50 g — foto y precio ───────
step('3. CAR-045 · Pasta de ajo Carmela 50 g — verificar precio + foto');

const PID_045       = 'e9bc39a1-434b-4e39-bf0d-c21d0e9899eb';
const VID_045       = 'a3ec84f8-1bec-44e6-970e-be06f399795b';
const imgPasta      = join(IMGS_DIR, 'CAR-045-03.webp');         // WebP 1080×1080 (actualizado dic-26)
const storePasta    = `${RID}/car-045/pasta-de-ajo-carmela-03.webp`;

const { data: p045 } = await svc.from('products')
  .select('base_price_cents').eq('id', PID_045).single();
const { data: vp045 } = await svc.from('product_variants')
  .select('price_cents').eq('id', VID_045).single();

// Precio debe ser 53 c (ya aplicado)
if (p045.base_price_cents === 53 && vp045.price_cents === 53) {
  skip(`Precio 53 c correcto en base y variante`);
} else {
  log(`  Precio actual: base=${p045.base_price_cents} c, variante=${vp045.price_cents} c → 53 c`);
  if (DRY_RUN) dry('Corrigiría precio a 53 c');
  else {
    await svc.from('products').update({ base_price_cents: 53 }).eq('id', PID_045).eq('restaurant_id', RID);
    await svc.from('product_variants').update({ price_cents: 53 }).eq('id', VID_045);
    ok('Precio corregido a 53 c');
  }
}

// Imagen: comprobar si la foto2 ya es la activa en position=0
const { data: img045 } = await svc.from('product_images')
  .select('id, storage_path').eq('product_id', PID_045).eq('position', 0).maybeSingle();

if (img045?.storage_path === storePasta) {
  skip(`Imagen ya apunta a ${storePasta.split('/').pop()}`);
} else if (!existsSync(imgPasta)) {
  warn(`Imagen no encontrada: ${imgPasta}`);
} else if (DRY_RUN) {
  dry(`Subiría/actualizaría imagen a ${storePasta}`);
} else {
  const buf = readFileSync(imgPasta);
  const { error: eu } = await svc.storage.from('product-images')
    .upload(storePasta, buf, { contentType: 'image/webp', upsert: true });
  if (eu) { warn(`upload pasta: ${eu.message}`); }
  else if (img045) {
    // Actualizar registro existente
    const { error: eu2 } = await svc.from('product_images')
      .update({ storage_path: storePasta, alt_text: 'Pasta de ajo Carmela 50 g' })
      .eq('id', img045.id);
    if (eu2) warn(`img_record update: ${eu2.message}`);
    else ok(`Imagen actualizada → ${storePasta.split('/').pop()}`);
  } else {
    // Insertar nuevo registro
    const { error: ei } = await svc.from('product_images').insert({
      product_id: PID_045, restaurant_id: RID,
      storage_path: storePasta, alt_text: 'Pasta de ajo Carmela 50 g', position: 0,
    });
    if (ei) warn(`img_record insert: ${ei.message}`);
    else ok(`Imagen insertada: ${storePasta.split('/').pop()}`);
  }
}

// ── Verificación de precios ──────────────────────────────────────
step('Verificación final de precios');

const checks = [
  { ref: 'CAR-036', pid: PID_036, vid: VID_036,  expected: 85  },
  { ref: 'CAR-046', pid: pid046,  vid: null,      expected: 130 },
  { ref: 'CAR-045', pid: PID_045, vid: VID_045,   expected: 53  },
];

let totalCents = 0;
for (const c of checks) {
  if (!c.pid || c.pid.startsWith('dry-')) { dry(`${c.ref}: dry-run, sin verificación real`); totalCents += c.expected; continue; }
  const { data: pr } = await svc.from('products').select('name, base_price_cents, is_published').eq('id', c.pid).single();
  const { data: vr } = await svc.from('product_variants').select('name, price_cents').eq('product_id', c.pid).limit(1);
  const baseOk = pr.base_price_cents === c.expected;
  const varOk  = !vr?.length || vr[0].price_cents === c.expected;
  const mark   = baseOk && varOk ? '✅' : '⚠️ ';
  log(`  ${mark} ${c.ref} "${pr.name}": base=${pr.base_price_cents}c | var=${vr?.[0]?.price_cents ?? '-'}c | published=${pr.is_published}`);
  totalCents += pr.base_price_cents;
}

const expected = 85 + 130 + 53;
log(`\n  Suma (1×036 + 1×046 + 1×045): ${totalCents} c = $${(totalCents/100).toFixed(2)} ${totalCents === expected ? '✅' : '⚠️  esperado ' + expected + ' c'}`);

if (DRY_RUN) log('\nEjecuta con --run para aplicar los cambios reales.\n');
else         log('\n✅ Script completado.\n');
