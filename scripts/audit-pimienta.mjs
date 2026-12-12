import { createClient } from '@supabase/supabase-js';
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_ROLE_KEY;
const svc = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });

const { data: rest } = await svc.from('restaurants').select('id,name,status').eq('slug','pimientapetshop').maybeSingle();
console.log('\n── RESTAURANTE ──────────────────────');
console.log(JSON.stringify(rest, null, 2));

const { data: prods } = await svc.from('products')
  .select('id,name,description,base_price_cents,is_published,is_available,position')
  .eq('restaurant_id', rest.id)
  .is('deleted_at', null)
  .order('position');
console.log('\n── PRODUCTOS ────────────────────────');
for (const p of prods) {
  console.log(`\n[${p.position}] ${p.name} — $${p.base_price_cents/100} pub=${p.is_published}`);
  console.log('  desc:', p.description?.substring(0,120));
}

const { data: imgs } = await svc.from('product_images')
  .select('id,product_id,storage_path,alt_text,position')
  .in('product_id', prods.map(p=>p.id))
  .order('product_id').order('position');
console.log('\n── IMÁGENES ─────────────────────────');
for (const p of prods) {
  const pimgs = imgs.filter(i => i.product_id === p.id);
  console.log(`\n${p.name}:`);
  for (const img of pimgs) {
    console.log(`  [pos ${img.position}] ${img.alt_text} → ${img.storage_path}`);
  }
}

const { data: variants } = await svc.from('product_variants')
  .select('id,product_id,name,price_cents,is_available,position')
  .in('product_id', prods.map(p=>p.id))
  .order('product_id').order('position');
console.log('\n── VARIANTES (tallas) ───────────────');
for (const p of prods) {
  const pvs = variants.filter(v => v.product_id === p.id);
  if (pvs.length) console.log(`${p.name}: ${pvs.map(v=>v.name).join(', ')}`);
}

const { data: og } = await svc.from('option_groups')
  .select('id,product_id,name,min_selections,max_selections')
  .in('product_id', prods.map(p=>p.id));
console.log('\n── GRUPOS DE OPCIONES ───────────────');
for (const p of prods) {
  const pog = og.filter(g => g.product_id === p.id);
  if (pog.length) console.log(`${p.name}: ${pog.map(g=>g.name).join(', ')}`);
}

// Check storage for pimienta files
const { data: storageFiles } = await svc.storage.from('restaurant-assets').list(`${rest.id}`, { limit: 200 });
console.log('\n── STORAGE (carpeta raíz) ───────────');
console.log(storageFiles?.map(f=>f.name).join('\n') ?? '(vacío)');
