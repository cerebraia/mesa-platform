import { createClient } from '@supabase/supabase-js';
const svc = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
const { data: rest } = await svc.from('restaurants').select('id,name').eq('slug','pimientapetshop').maybeSingle();
if (!rest) { console.error('Restaurante no encontrado'); process.exit(1); }
const { error } = await svc.from('restaurant_config').update({ catalog_columns: 3 }).eq('restaurant_id', rest.id);
if (error) { console.error('Error:', error.message); process.exit(1); }
// Verificar
const { data: cfg } = await svc.from('restaurant_config').select('catalog_columns').eq('restaurant_id', rest.id).maybeSingle();
console.log(`✅ ${rest.name}: catalog_columns = ${cfg?.catalog_columns}`);
