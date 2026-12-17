import { createClient } from '@supabase/supabase-js';
const svc = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {auth:{autoRefreshToken:false,persistSession:false}});
const {data:rest}=await svc.from('restaurants').select('id,name,slug,status').eq('slug','sexsiteccs').maybeSingle();
if(!rest){console.log('❌ sexsiteccs no existe');process.exit(1);}
console.log('Restaurante:',rest.name,rest.id);
// Check LOVENSE category
const {data:cats}=await svc.from('categories').select('id,name,position').eq('restaurant_id',rest.id).order('position');
console.log('Categorías:',cats?.map(c=>`${c.name}(${c.id.slice(0,8)})`).join(', '));
const lovCat=cats?.find(c=>c.name==='LOVENSE');
console.log('Cat LOVENSE:',lovCat?`existe (${lovCat.id})`:'NO existe');
// Check existing LOVENSE products by SKU in description
const {data:prods}=await svc.from('products').select('id,name,description').eq('restaurant_id',rest.id).is('deleted_at',null).ilike('description','%SEX-LOV%');
console.log('Productos LOVENSE existentes:',prods?.length??0);
// Max position
const {data:maxP}=await svc.from('products').select('position').eq('restaurant_id',rest.id).is('deleted_at',null).order('position',{ascending:false}).limit(1).maybeSingle();
console.log('Max position actual:',maxP?.position??0);
