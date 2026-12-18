/**
 * plan-migration-inventory.mjs
 * Genera inventario de planes y suscripciones + propuesta de migración.
 * No aplica cambios: solo registra el estado actual y la correspondencia propuesta.
 */
import { createClient } from '@supabase/supabase-js';
import { writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
const __dirname = dirname(fileURLToPath(import.meta.url));

const svc = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
  {auth:{autoRefreshToken:false,persistSession:false}});

const {data:plans} = await svc.from('plans').select('*').order('price_cents');
const {data:subs} = await svc.from('subscriptions').select('*').eq('status','active').order('starts_at');
const {data:rests} = await svc.from('restaurants').select('id,name,slug,status').is('deleted_at',null);

const inventory = {
  _generated_at: new Date().toISOString(),
  _note: 'Inventario pre-migración. No aplica cambios.',

  plans: plans.map(p => ({
    id: p.id, code: p.plan_code, name: p.name,
    price: p.price_cents/100, max_products: p.max_products, max_members: p.max_members,
    active: p.is_active, test: p.is_test, public: p.plan_visible_publicly,
  })),

  active_subscriptions: await Promise.all((subs??[]).map(async s => {
    const r = rests?.find(r=>r.id===s.restaurant_id);
    const p = plans?.find(p=>p.id===s.plan_id);
    const {count:prodPub} = await svc.from('products').select('id',{count:'exact',head:true})
      .eq('restaurant_id',s.restaurant_id).eq('is_published',true).is('deleted_at',null);
    const {count:prodAll} = await svc.from('products').select('id',{count:'exact',head:true})
      .eq('restaurant_id',s.restaurant_id).is('deleted_at',null);

    // Propose migration
    let migration_proposal = 'manual_review_required';
    let migration_reason = '';
    const pc = p?.plan_code;
    if (!r || r.status === 'suspended') {
      migration_proposal = 'keep_legacy';
      migration_reason = 'Tienda suspendida o sin registro; conservar suscripción actual';
    } else if (pc === 'wac-esencial' || pc === 'wac-ventas' || pc === 'wac-negocio' || pc === 'wac-personalizado') {
      migration_proposal = 'already_new_plan';
      migration_reason = 'Ya tiene plan nuevo';
    } else if (pc === 'inicio' && prodPub <= 50) {
      migration_proposal = 'keep_legacy_or_migrate_esencial';
      migration_reason = `${prodPub} prod publicados (<=50); puede migrar a wac-esencial si se renegocia precio`;
    } else if (pc === 'negocio' || pc === 'acompanado') {
      migration_proposal = 'keep_legacy';
      migration_reason = `Plan legacy con suscripción activa; precio diferente al nuevo. Requiere acuerdo.`;
    } else if (!pc && p?.name?.includes('Particular')) {
      migration_proposal = 'migrate_to_wac-personalizado-legacy';
      migration_reason = 'Plan Particular → ya etiquetado como wac-personalizado-legacy';
    } else {
      migration_proposal = 'manual_review_required';
      migration_reason = 'No hay correspondencia automática inequívoca';
    }

    return {
      store: r?.slug, store_name: r?.name, store_status: r?.status,
      plan_code: pc, plan_name: p?.name, price: p?.price_cents/100,
      products_published: prodPub, products_total: prodAll,
      sub_ends: s.ends_at?.slice(0,10)||'indefinida',
      migration_proposal, migration_reason,
    };
  })),
};

const outPath = join(__dirname,'..','docs','plan-migration-inventory.json');
writeFileSync(outPath, JSON.stringify(inventory, null, 2));
console.log('Inventario guardado en docs/plan-migration-inventory.json');
console.log('\nResumen de propuestas:');
const proposals = {};
for(const s of inventory.active_subscriptions){
  proposals[s.migration_proposal] = (proposals[s.migration_proposal]||0)+1;
}
Object.entries(proposals).forEach(([k,v])=>console.log(`  ${k}: ${v}`));
