import { createClient } from '@supabase/supabase-js';
const svc = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
  {auth:{autoRefreshToken:false,persistSession:false}});

// 1. Check slug availability
const {data:slugCheck} = await svc.from('restaurants').select('id,name,slug,status')
  .eq('slug','alinos-carmela').maybeSingle();
console.log('Slug alinos-carmela:', slugCheck ? `OCUPADO por "${slugCheck.name}" (${slugCheck.status})` : 'DISPONIBLE ✓');

// 2. Check wac-personalizado plan exists and is correct
const {data:plan} = await svc.from('plans').select('id,plan_code,name,price_cents,max_products,max_members,is_active,plan_visible_publicly')
  .eq('plan_code','wac-personalizado').maybeSingle();
console.log('\nPlan wac-personalizado:', plan ? JSON.stringify({
  id:plan.id.slice(0,8), name:plan.name, price:plan.price_cents/100,
  max_prod:plan.max_products, active:plan.is_active, public:plan.plan_visible_publicly
}) : 'NO ENCONTRADO');

// 3. Check import refs table
const {data:refCheck} = await svc.from('catalog_import_refs')
  .select('source_ref').like('source_ref','CAR-%').limit(1);
console.log('\ncatalog_import_refs CAR-*:', refCheck?.length === 0 ? 'Sin registros previos ✓' : `${refCheck?.length} registros existentes`);
