import { createClient } from '@supabase/supabase-js';
const svc = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
const RID = 'a02823ae-a54d-4115-91c6-2cb7d02c8bde';

const { data: prods } = await svc.from('products').select('id,name,base_price_cents,is_published,position,image_fit').eq('restaurant_id', RID).is('deleted_at', null).order('position');
console.log(`\nProductos activos: ${prods.length}`);
for (const p of prods) {
  const { data: imgs } = await svc.from('product_images').select('position,alt_text').eq('product_id', p.id).order('position');
  const { data: vars } = await svc.from('product_variants').select('name,price_cents').eq('product_id', p.id).order('position');
  const { data: og } = await svc.from('option_groups').select('id,name').eq('product_id', p.id);
  const imgList = imgs.map(i=>`[${i.position}]${i.alt_text?.split('—')[1]?.trim() ?? '?'}`).join(' ');
  const varList = vars.map(v=>`${v.name}=$${v.price_cents/100}`).join(', ');
  const ogList  = og.map(g=>g.name).join(', ');
  console.log(`  [${p.is_published?'pub':'bor'}] $${p.base_price_cents/100}  ${p.name}`);
  if (imgList) console.log(`        imgs: ${imgList}`);
  if (varList) console.log(`        vars: ${varList}`);
  if (ogList)  console.log(`        opts: ${ogList}`);
}

// Check categories
const { data: cats } = await svc.from('categories').select('id,name,position').eq('restaurant_id', RID).order('position');
console.log('\nCategorías:', cats.map(c=>`${c.name}(${c.id.slice(0,8)})`).join(', '));

// Check N01 Color option group specifically
const n01 = prods.find(p=>p.name.includes('personalizable'));
if (n01) {
  const { data: og } = await svc.from('option_groups').select('id,name').eq('product_id', n01.id);
  for (const g of og) {
    const { data: opts } = await svc.from('options').select('name').eq('option_group_id', g.id).order('position');
    console.log(`\nN01 grupo "${g.name}": ${opts.map(o=>o.name).join(', ')}`);
  }
}
