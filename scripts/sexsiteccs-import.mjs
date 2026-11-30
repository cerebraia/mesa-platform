/**
 * scripts/sexsiteccs-import.mjs
 * Importa Sexsite CCS como negocio real en Wacatalog.
 *
 * Uso (desde la raíz del proyecto):
 *   node --env-file=.env.local scripts/sexsiteccs-import.mjs            # dry-run
 *   node --env-file=.env.local scripts/sexsiteccs-import.mjs --apply    # escritura real
 *   node --env-file=.env.local scripts/sexsiteccs-import.mjs --verify   # verificar estado
 *
 * Idempotente: puede ejecutarse varias veces sin duplicar negocios,
 * categorías, productos, variantes ni imágenes.
 *
 * Negocio:   Sexsite CCS (Sex Site Caracas)
 * Slug:      sexsiteccs
 * URL:       https://sexsiteccs.wacatalogo.com/
 * WhatsApp:  584164256980
 * Instagram: https://www.instagram.com/sexsiteccs1/
 * Plan:      Acompañado (400 productos) — código: acompanado
 * Moneda:    USD
 * Modalidad: Solo catálogo (orders_enabled = false)
 *
 * 211 productos / 60 variantes / 34 categorías origen / 547 imágenes vinculadas
 * 185 productos con foto | 26 sin foto (imágenes 2021 no disponibles)
 */

import { createClient }                                from '@supabase/supabase-js';
import { readFileSync, existsSync, writeFileSync }     from 'fs';
import { join, basename, extname, dirname }            from 'path';
import { fileURLToPath }                               from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const PKG  = join(ROOT, 'sexsiteccs-integracion');

// ── Mode ──────────────────────────────────────────────────────────────────────

const DRY_RUN = !process.argv.includes('--apply') && !process.argv.includes('--verify');
const VERIFY  = process.argv.includes('--verify');
const APPLY   = process.argv.includes('--apply');

// ── Env ───────────────────────────────────────────────────────────────────────

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('❌ Faltan NEXT_PUBLIC_SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en el entorno.');
  process.exit(1);
}

const svc = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

// ── Logging ───────────────────────────────────────────────────────────────────

function log(msg)  { process.stdout.write(msg + '\n'); }
function ok(msg)   { log(`  ✅ ${msg}`); }
function warn(msg) { log(`  ⚠️  ${msg}`); }
function err(msg)  { log(`  ❌ ${msg}`); }
function skip(msg) { log(`  ⏭  ${msg}`); }
function info(msg) { log(`  ·  ${msg}`); }
function step(title) { log(`\n── ${title}`); }

// ── Helpers ───────────────────────────────────────────────────────────────────

function cleanText(html, maxLen) {
  if (!html) return null;
  const text = html
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;
  return text.length > maxLen ? text.slice(0, maxLen - 3) + '...' : text;
}

function truncate(str, max) {
  if (!str) return str;
  return str.length > max ? str.slice(0, max - 3) + '...' : str;
}

function contentTypeFor(filePath) {
  const ext = extname(filePath).toLowerCase();
  if (ext === '.webp') return 'image/webp';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.png') return 'image/png';
  return 'application/octet-stream';
}

async function uploadFile(bucket, storagePath, localPath, contentType) {
  if (DRY_RUN) { info(`  [dry-run] upload ${storagePath}`); return storagePath; }
  const data = readFileSync(localPath);
  const { error } = await svc.storage.from(bucket).upload(storagePath, data, {
    contentType,
    upsert: true,
  });
  if (error) throw new Error(`Storage ${storagePath}: ${error.message}`);
  return storagePath;
}

// ── Load source data ──────────────────────────────────────────────────────────

const negocio  = JSON.parse(readFileSync(join(PKG, 'negocio.json'),   'utf8'));
const catsSrc  = JSON.parse(readFileSync(join(PKG, 'categorias.json'),'utf8'));
const prodsSrc = JSON.parse(readFileSync(join(PKG, 'productos.json'), 'utf8'));
const varsSrc  = JSON.parse(readFileSync(join(PKG, 'variantes.json'), 'utf8'));
const informe  = JSON.parse(readFileSync(join(PKG, 'informe.json'),   'utf8'));

// Variants by parent source_id
const variantsByParent = {};
for (const v of varsSrc) {
  if (!variantsByParent[v.parent_source_id]) variantsByParent[v.parent_source_id] = [];
  variantsByParent[v.parent_source_id].push(v);
}

// ── Category normalization ────────────────────────────────────────────────────
// Meta-categories to skip
const META_CAT_IDS = new Set(['15', '120']);

// Raw name lookup
const catRawName = {};
for (const c of catsSrc) catRawName[c.source_id] = c.name;

// Parent lookup
const catParentId = {};
for (const c of catsSrc) catParentId[c.source_id] = c.parent_source_id;

// Count name occurrences (excluding meta)
const catNameOccurrences = {};
for (const c of catsSrc) {
  if (META_CAT_IDS.has(c.source_id)) continue;
  catNameOccurrences[c.name] = (catNameOccurrences[c.name] || 0) + 1;
}

// Build display names — disambiguate duplicates by appending parent name
const catDisplayName = {};
for (const c of catsSrc) {
  if (META_CAT_IDS.has(c.source_id)) continue;
  if (catNameOccurrences[c.name] > 1 && c.parent_source_id !== '0') {
    const parentName = catRawName[c.parent_source_id] || c.parent_source_id;
    catDisplayName[c.source_id] = `${c.name} (${parentName})`;
  } else {
    catDisplayName[c.source_id] = c.name;
  }
}

// Pick best category for a product: exclude meta, prefer subcategories (depth > 0)
function pickCategory(categoryIds) {
  const valid = categoryIds.filter(id => !META_CAT_IDS.has(id) && catDisplayName[id]);
  if (!valid.length) return null;
  const subs = valid.filter(id => catParentId[id] !== '0');
  return subs.length ? subs[0] : valid[0];
}

// Which categories are actually used by products
const usedCatSourceIds = new Set();
for (const p of prodsSrc) {
  const best = pickCategory(p.category_ids);
  if (best) usedCatSourceIds.add(best);
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  log('\n╔══════════════════════════════════════════════════╗');
  log('║   Sexsite CCS — importación Wacatalog            ║');
  log('╚══════════════════════════════════════════════════╝\n');

  if (DRY_RUN) log('  Modo: DRY-RUN (sin escrituras)\n');
  else if (VERIFY) log('  Modo: VERIFY (consulta sin modificar)\n');
  else {
    log('  Modo: ESCRITURA REAL');
    log(`  BD  : ${SUPABASE_URL}`);
    log('  Tienes 5 segundos para cancelar con Ctrl+C...\n');
    await new Promise(r => setTimeout(r, 5000));
  }

  const manifest = {
    slug:          negocio.slug,
    restaurant_id: null,
    plan:          null,
    categories:    [],
    products:      [],
    images_uploaded:   0,
    images_missing:    0,
    images_no_local:   0,
    missing_images_26: informe.products_without_images || [],
    generated_at:  new Date().toISOString(),
  };

  // ── 1. Negocio ─────────────────────────────────────────────────────────────
  step('1. Negocio');

  const { data: existingBiz, error: bizLookupErr } = await svc
    .from('restaurants')
    .select('id, name, status, slug')
    .eq('slug', negocio.slug)
    .is('deleted_at', null)
    .maybeSingle();

  if (bizLookupErr) { err(`Lookup negocio: ${bizLookupErr.message}`); process.exit(1); }

  let restaurantId;

  if (existingBiz) {
    warn(`Slug "${negocio.slug}" ya existe (ID: ${existingBiz.id}, status: ${existingBiz.status}) — reutilizando`);
    restaurantId = existingBiz.id;
  } else if (VERIFY) {
    warn(`Slug "${negocio.slug}" no encontrado en BD.`);
    restaurantId = null;
  } else if (DRY_RUN) {
    info(`[dry-run] INSERT restaurants slug="${negocio.slug}"`);
    restaurantId = '00000000-0000-0000-0000-000000000000';
  } else {
    const { data: r, error: bizErr } = await svc.from('restaurants').insert({
      name:          negocio.name,
      slug:          negocio.slug,
      currency:      'USD',
      timezone:      negocio.timezone,
      status:        'active',
      business_type: 'store',
    }).select('id').single();
    if (bizErr) { err(`No se pudo crear el negocio: ${bizErr.message}`); process.exit(1); }
    restaurantId = r.id;
    ok(`Negocio creado: ${restaurantId}`);
  }

  manifest.restaurant_id = restaurantId;

  if (VERIFY && !restaurantId) {
    log('\n  Negocio no encontrado. Ejecuta con --apply para crearlo.');
    return;
  }

  // ── 2. Configuración ───────────────────────────────────────────────────────
  step('2. Configuración');

  const bizDescription = `Sexshop en Caracas. ${negocio.address}`;
  const configPayload = {
    restaurant_id:    restaurantId,
    description:      truncate(bizDescription, 300),
    primary_color:    negocio.colors.primary,    // #ED1375 fucsia
    secondary_color:  negocio.colors.secondary,  // #914494 morado
    background_color: '#ffffff',
    font_family:      null,  // Poppins (default del sistema)
    whatsapp:         negocio.whatsapp,
    instagram_url:    negocio.instagram,
    address:          truncate(negocio.address, 300),
    orders_enabled:   false,
    pickup_enabled:   true,
    pickup_address:   truncate(negocio.address, 300),
    pickup_notes:     'Atención lunes a sábado de 11:00 a. m. a 7:00 p. m.',
    delivery_enabled: false,
  };

  if (!DRY_RUN && !VERIFY) {
    const { error: cfgErr } = await svc.from('restaurant_config')
      .upsert(configPayload, { onConflict: 'restaurant_id' });
    if (cfgErr) err(`Config: ${cfgErr.message}`);
    else ok(`Config guardada (fucsia ${negocio.colors.primary}, morado ${negocio.colors.secondary})`);
  } else if (VERIFY) {
    const { data: cfg } = await svc.from('restaurant_config')
      .select('primary_color, secondary_color, orders_enabled, whatsapp')
      .eq('restaurant_id', restaurantId).maybeSingle();
    if (cfg) ok(`Config: color=${cfg.primary_color} orders=${cfg.orders_enabled} wa=${cfg.whatsapp}`);
    else warn('Config no encontrada');
  } else {
    info(`[dry-run] UPSERT restaurant_config primary_color=${negocio.colors.primary}`);
  }

  // ── 3. Logo ────────────────────────────────────────────────────────────────
  step('3. Logo');

  const logoLocalPath = join(PKG, negocio.logo);
  if (!existsSync(logoLocalPath)) {
    warn(`Logo no encontrado: ${logoLocalPath}`);
  } else if (VERIFY) {
    const { data: cfg } = await svc.from('restaurant_config')
      .select('logo_path').eq('restaurant_id', restaurantId).maybeSingle();
    if (cfg?.logo_path) ok(`Logo path en BD: ${cfg.logo_path}`);
    else warn('Logo_path no configurado');
  } else {
    const logoStoragePath = `${restaurantId}/logo.png`;
    try {
      await uploadFile('restaurant-assets', logoStoragePath, logoLocalPath, 'image/png');
      if (!DRY_RUN) {
        const { error: logoErr } = await svc.from('restaurant_config')
          .update({ logo_path: logoStoragePath })
          .eq('restaurant_id', restaurantId);
        if (logoErr) err(`Logo update config: ${logoErr.message}`);
        else ok(`Logo subido: ${logoStoragePath}`);
      }
    } catch (e) {
      err(`Logo: ${e.message}`);
    }
  }

  // ── 4. Plan ────────────────────────────────────────────────────────────────
  step('4. Suscripción (plan Acompañado — 400 productos)');

  const { data: existingSub } = await svc.from('subscriptions')
    .select('id, status, plan_id, plans(name, plan_code, max_products)')
    .eq('restaurant_id', restaurantId)
    .eq('status', 'active')
    .maybeSingle();

  if (existingSub) {
    warn(`Suscripción activa ya existe (ID: ${existingSub.id}, plan: ${existingSub.plans?.name}) — se omite`);
    manifest.plan = existingSub.plans?.name || existingSub.plan_id;
  } else if (VERIFY) {
    warn('Sin suscripción activa');
  } else {
    const { data: plan } = await svc.from('plans')
      .select('id, name, plan_code, price_cents, max_products')
      .eq('plan_code', 'acompanado')
      .eq('is_active', true)
      .maybeSingle();

    if (!plan) {
      // Fallback: plan with >= 400 products
      const { data: planAlt } = await svc.from('plans')
        .select('id, name, plan_code, price_cents, max_products')
        .gte('max_products', 400)
        .eq('is_active', true)
        .order('max_products', { ascending: true })
        .limit(1)
        .maybeSingle();

      if (!planAlt) {
        warn('No hay plan con capacidad ≥ 400 productos. Asignar suscripción manualmente en /admin.');
      } else if (!DRY_RUN) {
        await createSubscription(svc, restaurantId, planAlt, manifest);
      } else {
        info(`[dry-run] INSERT subscriptions plan="${planAlt.name}" max=${planAlt.max_products}`);
      }
    } else if (!DRY_RUN) {
      await createSubscription(svc, restaurantId, plan, manifest);
    } else {
      info(`[dry-run] INSERT subscriptions plan="${plan.name}" max=${plan.max_products}`);
    }
  }

  // ── 5. Horarios ────────────────────────────────────────────────────────────
  step('5. Horarios (lunes–sábado 11:00–19:00)');

  const { data: existingHours } = await svc.from('business_hours')
    .select('id, day_of_week').eq('restaurant_id', restaurantId);

  if (existingHours && existingHours.length > 0) {
    warn(`Horarios ya configurados (${existingHours.length} intervalos) — se omite`);
  } else if (!DRY_RUN && !VERIFY) {
    // day_of_week: 0=domingo … 6=sábado. Lun=1 … Sáb=6.
    const hoursRows = [1,2,3,4,5,6].map(dow => ({
      restaurant_id: restaurantId,
      day_of_week:   dow,
      opens_at:      '11:00',
      closes_at:     '19:00',
      is_active:     true,
    }));
    const { error: hoursErr } = await svc.from('business_hours').insert(hoursRows);
    if (hoursErr) err(`Horarios: ${hoursErr.message}`);
    else ok('Horarios lunes–sábado 11:00–19:00 creados');
  } else if (!VERIFY) {
    info('[dry-run] INSERT business_hours lun–sáb 11:00–19:00');
  }

  // ── 6. Medios de pago ──────────────────────────────────────────────────────
  step('6. Medios de pago');

  const { data: existingPM } = await svc.from('payment_methods')
    .select('id').eq('restaurant_id', restaurantId).limit(1);

  if (existingPM && existingPM.length > 0) {
    warn('Medios de pago ya configurados — se omite');
  } else if (!DRY_RUN && !VERIFY) {
    const pmRows = [
      { restaurant_id: restaurantId, name: 'Efectivo',       type: 'cash',           is_active: true, position: 0 },
      { restaurant_id: restaurantId, name: 'Pago Móvil',     type: 'mobile_payment', is_active: true, position: 1 },
      { restaurant_id: restaurantId, name: 'Zelle',          type: 'other',          is_active: true, position: 2 },
      { restaurant_id: restaurantId, name: 'PayPal',         type: 'other',          is_active: true, position: 3 },
      { restaurant_id: restaurantId, name: 'Binance Pay',    type: 'other',          is_active: true, position: 4 },
      { restaurant_id: restaurantId, name: 'Banesco Panamá', type: 'transfer',       is_active: true, position: 5 },
    ];
    const { error: pmErr } = await svc.from('payment_methods').insert(pmRows);
    if (pmErr) err(`Medios de pago: ${pmErr.message}`);
    else ok('6 medios de pago creados (Efectivo, Pago Móvil, Zelle, PayPal, Binance Pay, Banesco Panamá)');
  } else if (!VERIFY) {
    info('[dry-run] INSERT payment_methods (6)');
  }

  // ── 7. Categorías ──────────────────────────────────────────────────────────
  step(`7. Categorías (${usedCatSourceIds.size} usadas de 34)`);

  const catUuidMap = {};   // source_id → UUID en Wacatalog

  const usedCats = catsSrc
    .filter(c => usedCatSourceIds.has(c.source_id))
    .sort((a, b) => parseInt(a.source_id) - parseInt(b.source_id));

  for (let i = 0; i < usedCats.length; i++) {
    const c = usedCats[i];
    const displayName = catDisplayName[c.source_id];

    const { data: existingCat } = await svc.from('categories')
      .select('id')
      .eq('restaurant_id', restaurantId)
      .eq('name', displayName)
      .maybeSingle();

    if (existingCat) {
      skip(`Categoría "${displayName}" (${existingCat.id})`);
      catUuidMap[c.source_id] = existingCat.id;
    } else if (!DRY_RUN && !VERIFY) {
      const { data: cat, error: catErr } = await svc.from('categories').insert({
        restaurant_id: restaurantId,
        name:          displayName,
        position:      i,
        is_active:     true,
      }).select('id').single();
      if (catErr) { err(`Categoría "${displayName}": ${catErr.message}`); continue; }
      ok(`Categoría "${displayName}" → ${cat.id}`);
      catUuidMap[c.source_id] = cat.id;
    } else {
      info(`[dry-run] Categoría "${displayName}"`);
      catUuidMap[c.source_id] = `dry-${c.source_id}`;
    }

    manifest.categories.push({
      source_id:          c.source_id,
      source_name:        c.name,
      source_parent_id:   c.parent_source_id,
      display_name:       displayName,
      uuid:               catUuidMap[c.source_id] || null,
    });
  }

  // ── 8. Productos ───────────────────────────────────────────────────────────
  step(`8. Productos (${prodsSrc.length} fichas)`);

  let created = 0, updated = 0, productErrors = 0;
  let imagesUploaded = 0, imagesMissing = 0, imagesNoLocal = 0;

  // SHA256 → storagePath for cross-product image dedup
  const uploadedSha = {};

  for (let idx = 0; idx < prodsSrc.length; idx++) {
    const p = prodsSrc[idx];
    const catSourceId = pickCategory(p.category_ids);
    if (!catSourceId) {
      err(`Sin categoría para "${p.name}" (${p.source_id}) — omitido`);
      productErrors++;
      continue;
    }

    const categoryId = catUuidMap[catSourceId];
    if (!categoryId) {
      err(`Categoría ${catSourceId} sin UUID para "${p.name}" — omitido`);
      productErrors++;
      continue;
    }

    // ── Price ───────────────────────────────────────────────────────────────
    const variants = variantsByParent[p.source_id] || [];

    // For variable products: base_price = min variant price
    let basePriceCents = p.price_cents;
    if (p.type === 'variable' && variants.length > 0) {
      basePriceCents = Math.min(...variants.map(v => v.price_cents));
    }

    // Sale price: only if not expired (today = 2026-11-30)
    let promoCents = null;
    const TODAY = '2026-11-30';
    if (p.sale_price_cents && (!p.sale_dates_to || p.sale_dates_to >= TODAY)) {
      if (p.sale_price_cents < basePriceCents) promoCents = p.sale_price_cents;
    }

    // ── Variants payload ────────────────────────────────────────────────────
    // Sort variants by sort_order then source_id
    const sortedVariants = [...variants].sort(
      (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || parseInt(a.source_id) - parseInt(b.source_id)
    );

    const variantsPayload = sortedVariants.map(v => {
      // Build variant name from variation_attributes values
      const attrVals = Object.values(v.variation_attributes || {}).filter(Boolean);
      const varName = attrVals.length > 0
        ? attrVals.join(' / ')
        : v.short_description || v.name;
      return {
        name:         truncate(varName, 100),
        price_cents:  v.price_cents,
        is_available: v.stock_status === 'instock',
      };
    });

    // ── Stock ───────────────────────────────────────────────────────────────
    const isAvailable = p.stock_status === 'instock';

    // ── Description ─────────────────────────────────────────────────────────
    // Prefer short_description if set; fall back to description
    const rawDesc = (p.short_description && p.short_description.trim())
      ? p.short_description
      : p.description;
    const description = cleanText(rawDesc, 500);

    // ── Name ────────────────────────────────────────────────────────────────
    const productName = truncate(p.name, 150);

    // ── Idempotence: look up by stable_key stored in name (name is unique per biz) ─
    const { data: existingP } = await svc.from('products')
      .select('id')
      .eq('restaurant_id', restaurantId)
      .eq('name', productName)
      .is('deleted_at', null)
      .maybeSingle();

    let productId;

    if (!DRY_RUN && !VERIFY) {
      const productPayload = {
        id:               existingP?.id ?? null,
        category_id:      categoryId,
        name:             productName,
        description:      description,
        base_price_cents: basePriceCents,
        promo_price_cents: promoCents,
        is_available:     isAvailable,
        is_published:     true,
        position:         idx,
        image_fit:        'contain',
      };

      const { data: pid, error: rpcErr } = await svc.rpc('upsert_product_admin', {
        p_restaurant_id: restaurantId,
        p_product:       productPayload,
        p_variants:      variantsPayload,
        p_option_groups: [],
      });

      if (rpcErr) {
        err(`"${productName}": ${rpcErr.message}`);
        productErrors++;
        continue;
      }

      productId = pid;
      if (existingP) { updated++; warn(`Actualizado: "${productName}"`); }
      else { created++; }

      if ((created + updated) % 20 === 0) {
        info(`  → ${created + updated}/${prodsSrc.length} procesados`);
      }
    } else {
      productId = `dry-${p.source_id}`;
      if (DRY_RUN) {
        info(`[dry-run] "${productName}" cat="${catDisplayName[catSourceId]}" vars=${variantsPayload.length} available=${isAvailable}`);
      }
    }

    // ── Imágenes ─────────────────────────────────────────────────────────────
    // Combine parent images + variant images (dedup by SHA256)
    const seenShas = new Set();
    const allImages = [];

    for (const img of p.images) {
      if (!seenShas.has(img.sha256)) { seenShas.add(img.sha256); allImages.push(img); }
    }
    for (const v of sortedVariants) {
      for (const img of (v.images || [])) {
        if (!seenShas.has(img.sha256)) { seenShas.add(img.sha256); allImages.push(img); }
      }
    }

    if (!DRY_RUN && !VERIFY && allImages.length > 0) {
      const { data: existingImgs } = await svc.from('product_images')
        .select('id').eq('product_id', productId).eq('restaurant_id', restaurantId);

      if (existingImgs && existingImgs.length > 0) {
        skip(`  Imágenes ya registradas para "${productName}" (${existingImgs.length})`);
      } else {
        let position = 0;
        for (const img of allImages) {
          const localPath = join(PKG, img.path);
          if (!existsSync(localPath)) {
            warn(`  Imagen no encontrada localmente: ${img.path}`);
            imagesNoLocal++;
            continue;
          }

          // Reuse existing storage path if same file was already uploaded
          let storagePath = uploadedSha[img.sha256];
          if (!storagePath) {
            storagePath = `${restaurantId}/${productId}/${position}_${basename(img.path)}`;
            try {
              await uploadFile('product-images', storagePath, localPath, contentTypeFor(localPath));
              uploadedSha[img.sha256] = storagePath;
              imagesUploaded++;
            } catch (e) {
              err(`  Upload imagen: ${e.message}`);
              continue;
            }
          }

          const { error: imgErr } = await svc.from('product_images').insert({
            product_id:     productId,
            restaurant_id:  restaurantId,
            storage_path:   storagePath,
            thumbnail_path: null,
            alt_text:       truncate(productName, 200),
            position,
          });
          if (imgErr) err(`  product_images insert: ${imgErr.message}`);
          position++;
        }
      }
    } else if (DRY_RUN && allImages.length > 0) {
      let found = 0;
      for (const img of allImages) {
        if (existsSync(join(PKG, img.path))) found++;
      }
      info(`  imágenes: ${found}/${allImages.length} disponibles localmente`);
    }

    if (allImages.length === 0) imagesMissing++;

    manifest.products.push({
      source_id:      p.source_id,
      stable_key:     p.stable_key,
      name:           productName,
      type:           p.type,
      uuid:           DRY_RUN ? null : productId,
      category_uuid:  DRY_RUN ? null : categoryId,
      category_name:  catDisplayName[catSourceId],
      is_published:   true,
      is_available:   isAvailable,
      stock_status:   p.stock_status,
      images_in_pkg:  allImages.length,
      variants_count: variantsPayload.length,
    });
  }

  manifest.images_uploaded = imagesUploaded;
  manifest.images_missing  = imagesMissing;
  manifest.images_no_local = imagesNoLocal;

  // ── 9. Verificación de conteos ─────────────────────────────────────────────
  step('9. Verificación');

  if (!DRY_RUN && restaurantId) {
    const { count: catCount } = await svc.from('categories')
      .select('id', { count: 'exact', head: true })
      .eq('restaurant_id', restaurantId);
    const { count: prodCount } = await svc.from('products')
      .select('id', { count: 'exact', head: true })
      .eq('restaurant_id', restaurantId)
      .is('deleted_at', null);
    const { count: publishedCount } = await svc.from('products')
      .select('id', { count: 'exact', head: true })
      .eq('restaurant_id', restaurantId)
      .eq('is_published', true)
      .is('deleted_at', null);
    const { count: varCount } = await svc.from('product_variants')
      .select('id', { count: 'exact', head: true })
      .eq('restaurant_id', restaurantId);
    const { count: imgCount } = await svc.from('product_images')
      .select('id', { count: 'exact', head: true })
      .eq('restaurant_id', restaurantId);

    ok(`Categorías en BD:   ${catCount}  (esperado: ${usedCats.length})`);
    ok(`Productos en BD:     ${prodCount}  (esperado: ${prodsSrc.length})`);
    ok(`Publicados:          ${publishedCount}  (esperado: ${prodsSrc.length})`);
    ok(`Variantes en BD:     ${varCount}  (esperado: ${varsSrc.length})`);
    ok(`Imágenes en BD:      ${imgCount}`);

    if (prodCount !== prodsSrc.length) {
      warn(`⚠ Conteo de productos no coincide. Verifica errores arriba.`);
    }
    if (varCount !== varsSrc.length) {
      warn(`⚠ Conteo de variantes no coincide. Verifica errores arriba.`);
    }
  }

  // ── 10. Resumen ────────────────────────────────────────────────────────────
  step('10. Resumen final');

  log('');
  log(`  Negocio:        ${negocio.name} (${negocio.slug})`);
  log(`  Restaurant ID:  ${restaurantId}`);
  log(`  URL catálogo:   https://${negocio.slug}.wacatalogo.com/`);
  log(`  Productos:      creados=${created} actualizados=${updated} errores=${productErrors}`);
  log(`  Imágenes:       subidas=${imagesUploaded} sin local=${imagesNoLocal} sin foto=${imagesMissing}`);
  log(`  Sin imagen (26 productos de uploads/2021/12 no disponibles en ZIP):`);
  for (const mp of (informe.products_without_images || []).slice(0, 5)) {
    log(`    · ${mp.source_id} ${mp.name}`);
  }
  if ((informe.products_without_images || []).length > 5) {
    log(`    · ... ${informe.products_without_images.length - 5} más (ver manifiesto)`);
  }
  log('');

  // ── Manifiesto ─────────────────────────────────────────────────────────────
  if (!VERIFY) {
    const manifestPath = join(ROOT, 'docs', 'sexsiteccs-import-manifest.json');
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
    ok(`Manifiesto guardado: docs/sexsiteccs-import-manifest.json`);
  }

  if (DRY_RUN) {
    log('\n  Dry-run completado. Ejecuta con --apply para escribir los datos.');
  } else if (VERIFY) {
    log('\n  Verificación completada.');
  } else {
    log('\n  Importación completada. Verifica en:');
    log(`  · https://sexsiteccs.wacatalogo.com/`);
    log(`  · /admin/restaurants (panel administración)`);
  }
}

// ── Helper: crear suscripción ──────────────────────────────────────────────────

async function createSubscription(svc, restaurantId, plan, manifest) {
  const { data: sub, error: subErr } = await svc.from('subscriptions').insert({
    restaurant_id: restaurantId,
    plan_id:       plan.id,
    status:        'active',
    starts_at:     new Date().toISOString(),
    ends_at:       null,
    notes:         `${plan.name} (${plan.plan_code}) · alta importación Sexsite CCS · hasta ${plan.max_products} prods.`,
  }).select('id').single();
  if (subErr) {
    err(`Suscripción: ${subErr.message}`);
  } else {
    ok(`Suscripción creada: ${sub.id} (${plan.name} · $${plan.price_cents / 100}/mes · ${plan.max_products} prods.)`);
    manifest.plan = plan.name;
  }
}

// ── Entry point ───────────────────────────────────────────────────────────────

main().catch(e => {
  console.error('\n❌ Error fatal:', e.message);
  process.exit(1);
});
