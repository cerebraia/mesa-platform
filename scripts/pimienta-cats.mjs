import { createClient } from '@supabase/supabase-js';
const svc = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
const { data: rest } = await svc.from('restaurants').select('id').eq('slug','pimientapetshop').maybeSingle();
const { data: cats } = await svc.from('categories').select('id,name,position,is_active').eq('restaurant_id', rest.id).order('position');
console.log('Categorías:', JSON.stringify(cats, null, 2));
const { data: prods } = await svc.from('products').select('id,name,base_price_cents,is_published,category_id,position').eq('restaurant_id', rest.id).is('deleted_at', null).order('position');
console.log('Productos:', JSON.stringify(prods, null, 2));
