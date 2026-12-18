import { createClient } from '@supabase/supabase-js';
const svc = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
  {auth:{autoRefreshToken:false,persistSession:false}});

const {data:plans} = await svc.from('plans').select('*').order('price_cents');
console.log('=== PLANS ===');
for(const p of plans){
  const {count:subC} = await svc.from('subscriptions').select('id',{count:'exact',head:true}).eq('plan_id',p.id).eq('status','active');
  console.log(JSON.stringify({
    id:p.id.slice(0,8), code:p.plan_code, name:p.name,
    price:p.price_cents/100, max_prod:p.max_products, max_mem:p.max_members,
    active:p.is_active, test:p.is_test, activeSubs:subC
  }));
}

const {data:subs} = await svc.from('subscriptions')
  .select('id,restaurant_id,plan_id,status,starts_at,ends_at').eq('status','active').order('starts_at');
console.log('\n=== ACTIVE SUBSCRIPTIONS ===');
for(const s of subs??[]){
  const {data:r}=await svc.from('restaurants').select('name,slug,status').eq('id',s.restaurant_id).maybeSingle();
  const plan_p=plans.find(p=>p.id===s.plan_id);
  const {count:prodPub}=await svc.from('products').select('id',{count:'exact',head:true}).eq('restaurant_id',s.restaurant_id).eq('is_published',true).is('deleted_at',null);
  const {count:prodAll}=await svc.from('products').select('id',{count:'exact',head:true}).eq('restaurant_id',s.restaurant_id).is('deleted_at',null);
  console.log(JSON.stringify({
    store:r?.slug, storeStatus:r?.status,
    plan:plan_p?.plan_code, planName:plan_p?.name, price:plan_p?.price_cents/100,
    prodPublished:prodPub, prodTotal:prodAll, ends:s.ends_at?.slice(0,10)||'indefinida'
  }));
}
