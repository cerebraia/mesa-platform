/**
 * verify-lovense.mjs — Verificación completa del lote LOVENSE en Sexsite CCS.
 * Comprueba: conteos, imágenes, carruseles, Hush 2 variantes y SKUs.
 */
import { createClient } from '@supabase/supabase-js';
const svc = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { autoRefreshToken: false, persistSession: false } });

const RID   = '3f0c8f8c-c761-4c8e-ac81-9dd71a7aa6de';
const SLUG  = 'sexsiteccs';
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;

// Confirm restaurant
const { data: rest } = await svc.from('restaurants').select('id,name,slug').eq('id', RID).maybeSingle();
if (!rest || rest.slug !== SLUG) { console.error('❌ Mismatch'); process.exit(1); }
console.log(`✅ Restaurante: ${rest.name} [${rest.slug}]\n`);

// Get LOVENSE category
const { data: cat } = await svc.from('categories').select('id,name')
  .eq('restaurant_id', RID).eq('name', 'LOVENSE').maybeSingle();
console.log(`Categoría LOVENSE: ${cat ? `✅ ${cat.id}` : '❌ NO EXISTE'}`);

// Get all LOVENSE products with images and variants
const { data: prods } = await svc.from('products')
  .select('id,name,description,is_published,base_price_cents,image_fit')
  .eq('restaurant_id', RID).eq('category_id', cat.id).is('deleted_at', null).order('position');

console.log(`\nProductos LOVENSE: ${prods.length} (esperado: 29)\n`);

let totalImgs = 0;
let carouselCount = 0;
let carouselOk = 0;
const issues = [];

// Expected carousels per product slug (from productos.json)
const EXPECTED_IMGS = {
  'Lovense Hush 2': 3, 'Máquina Lovense': 3, 'Lovense Harness': 3,
  'Lovense Gravity': 2, 'Lovense Gemini': 2, 'Lovense Lapis': 2,
  'Lovense Mission 2': 2, 'Lovense Spinel': 2, 'Lovense Velvo': 2,
  'Lovense Fizz': 2, 'Lovense Ferri Reserve': 2, 'Lovense Exomoon': 2,
  'Lovense Gush 2 Motion': 2,
};

for (const p of prods) {
  const { data: imgs } = await svc.from('product_images')
    .select('id,position,alt_text,storage_path').eq('product_id', p.id).order('position');
  const { data: vars } = await svc.from('product_variants')
    .select('id,name,price_cents,position').eq('product_id', p.id).order('position');

  totalImgs += imgs.length;
  const expected = EXPECTED_IMGS[p.name] ?? 1;
  const isCarousel = expected > 1;

  // Extract SKU from description
  const skuMatch = p.description?.match(/\[Referencia interna: (SEX-LOV-\d+)\]/);
  const sku = skuMatch ? skuMatch[1] : '???';

  // Check images in order
  const positions = imgs.map(i => i.position).sort((a,b) => a-b);
  const posOk = positions.length === expected && positions.every((p,i) => p === i);

  if (isCarousel) {
    carouselCount++;
    if (posOk) carouselOk++;
  }

  const pub  = p.is_published ? '✅ pub' : '📝 bor';
  const fit  = p.image_fit === 'contain' ? '🔲 contain' : `⚠️ ${p.image_fit}`;
  const imgStatus = posOk ? `✅ ${imgs.length} img${imgs.length>1?'s':''}` : `❌ ${imgs.length}/${expected} imgs (pos:${positions.join(',')})`;
  const varStr = vars.length ? `| vars:${vars.map(v=>v.name).join('|')}` : '';

  console.log(`${pub} [${sku}] ${p.name} | ${imgStatus} ${fit} ${varStr}`);

  if (!posOk) issues.push(`${sku} ${p.name}: imágenes ${imgs.length}/${expected} pos:[${positions.join(',')}]`);
  if (p.is_published) issues.push(`${sku} ${p.name}: está PUBLICADO (debería ser borrador)`);

  // Hush 2 deep check
  if (p.name === 'Lovense Hush 2') {
    console.log('\n  ── Hush 2 — verificación de tallas ──');
    for (const v of vars) {
      const imgIdx = v.position; // variant pos 0→img 0 (XS), pos 1→img 1 (S), pos 2→img 2 (L)
      const img = imgs.find(i => i.position === imgIdx);
      const talla = v.name.split(' — ')[0]; // "XS", "S", "L"
      const imgRef = img ? img.alt_text : '(sin imagen en pos)';
      const ok = img != null;
      console.log(`  ${ok?'✅':'❌'} Variante "${v.name}" → pos ${imgIdx} → ${imgRef}`);
      if (!ok) issues.push(`Hush 2: variante ${v.name} sin imagen en posición ${imgIdx}`);
    }
    // Verify image URLs are reachable
    for (const img of imgs) {
      const url = `${SUPABASE_URL}/storage/v1/object/public/product-images/${img.storage_path}`;
      try {
        const r = await fetch(url, { method: 'HEAD' });
        console.log(`  ${r.ok?'✅':'❌'} Imagen pos ${img.position}: HTTP ${r.status} — ${img.storage_path.split('/').pop()}`);
        if (!r.ok) issues.push(`Hush 2 img pos${img.position}: HTTP ${r.status}`);
      } catch(e) { console.log(`  ⚠️  No se pudo verificar: ${e.message}`); }
    }
    console.log('');
  }
}

// Summary
console.log(`\n${'─'.repeat(60)}`);
console.log(`Total imágenes en DB:  ${totalImgs} (esperadas: 45)`);
console.log(`Carruseles (>1 img):   ${carouselCount} productos, ${carouselOk} con orden correcto`);
console.log(`\nProblemas encontrados: ${issues.length}`);
issues.forEach(i => console.log(`  ❌ ${i}`));
if (issues.length === 0) console.log('  ✅ Ninguno');
