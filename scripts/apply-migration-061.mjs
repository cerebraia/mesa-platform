/**
 * apply-migration-061.mjs — Aplica migración 061 (weight_config) vía pg.
 *
 * Uso: node --env-file=.env.local scripts/apply-migration-061.mjs
 */
import { createClient } from '@supabase/supabase-js';

const URL_SB  = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SVC_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const DB_URL  = process.env.MESA_DATABASE_URL;

if (!URL_SB || !SVC_KEY) {
  console.error('Faltan NEXT_PUBLIC_SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY');
  process.exit(1);
}

const svc = createClient(URL_SB, SVC_KEY, { auth: { autoRefreshToken: false, persistSession: false } });

// Verify columns exist by trying to read them
const { data: check, error: checkErr } = await svc
  .from('restaurant_config')
  .select('delivery_cutoff_hour')
  .eq('restaurant_id', '6e931f64-6545-4772-9b19-504eef3d10fa')
  .maybeSingle();

if (checkErr?.message?.includes('column') || checkErr?.code === 'PGRST204') {
  console.log('Columns do not exist yet — migration 061 DDL must be run via psql or Supabase Studio.');
  console.log('SQL file: supabase/migrations/20261223000061_weight_config.sql');
  console.log('');
  console.log('Alternatively, run in Supabase Studio SQL Editor:');
  console.log('  ALTER TABLE restaurant_config');
  console.log('    ADD COLUMN IF NOT EXISTS weight_rules_note text,');
  console.log('    ADD COLUMN IF NOT EXISTS delivery_schedule_note text,');
  console.log('    ADD COLUMN IF NOT EXISTS delivery_cutoff_hour smallint;');
  console.log('  GRANT SELECT (weight_rules_note, delivery_schedule_note, delivery_cutoff_hour) ON restaurant_config TO anon;');
  process.exit(1);
}

// Columns exist — set TPE values
const { error: upErr } = await svc
  .from('restaurant_config')
  .update({
    weight_rules_note:
      'La marisquería se pide desde 500 g, en incrementos de 500 g; ' +
      'los filetes vienen empacados al vacío de 1 kg; ' +
      'y los pescados y ruedas se piden desde 1 kg, en incrementos de 500 g.',
    delivery_schedule_note:
      'Haz tu pedido el día anterior o el mismo día antes de las 9:00 a. m. ' +
      'Las rutas comienzan a salir aproximadamente a las 9:00 a. m. ' +
      'El delivery se realiza por zonas y no es un viaje directo o inmediato.',
    delivery_cutoff_hour: 9,
  })
  .eq('restaurant_id', '6e931f64-6545-4772-9b19-504eef3d10fa');

if (upErr) {
  console.error('Error setting TPE values:', upErr.message);
  process.exit(1);
}

const { data: verify } = await svc
  .from('restaurant_config')
  .select('delivery_cutoff_hour, weight_rules_note')
  .eq('restaurant_id', '6e931f64-6545-4772-9b19-504eef3d10fa')
  .single();

console.log('TPE config updated:');
console.log('  delivery_cutoff_hour:', verify?.delivery_cutoff_hour);
console.log('  weight_rules_note length:', verify?.weight_rules_note?.length ?? 0);
