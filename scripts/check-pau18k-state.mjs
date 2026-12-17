import { createClient } from '@supabase/supabase-js';
const svc = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });

const { data: rest } = await svc.from('restaurants').select('id,name,status,slug').eq('slug','pau18k').maybeSingle();
if (!rest) { console.log('❌ pau18k NO existe en la base de datos todavía.'); process.exit(0); }
console.log(`✅ Restaurante: ${rest.name} (${rest.id}) [${rest.status}]`);

const { data: cfg } = await svc.from('restaurant_config').select('primary_color,logo_path,allow_indexing,checkout_mode').eq('restaurant_id', rest.id).maybeSingle();
console.log('Config:', JSON.stringify(cfg));

const { data: cats } = await svc.from('categories').select('id,name,position').eq('restaurant_id', rest.id).order('position');
console.log('\nCategorías:', cats?.map(c=>`${c.name}(${c.id.slice(0,8)})`).join(', '));

const { data: prods } = await svc.from('products').select('id,name,base_price_cents,is_published,position').eq('restaurant_id', rest.id).is('deleted_at', null).order('position');
console.log(`\nProductos (${prods?.length}):`);
for (const p of prods ?? []) {
  const { data: imgs } = await svc.from('product_images').select('id').eq('product_id', p.id);
  console.log(`  [pub=${p.is_published}] ${p.name} — $${p.base_price_cents/100} | imgs: ${imgs?.length ?? 0}`);
}
