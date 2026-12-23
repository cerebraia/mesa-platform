/**
 * ddl-061.mjs — Aplica DDL de migración 061 via pg directamente.
 */
import pkg from 'pg';
const { Client } = pkg;

const DB_URL = process.env.MESA_DATABASE_URL;
if (!DB_URL) { console.error('MESA_DATABASE_URL no encontrada'); process.exit(1); }

// Strip sslmode from connection string and set via ssl option
const cleanUrl = DB_URL.replace(/[?&]sslmode=[^&]*/g, '').replace(/\?$/, '');
const c = new Client({ connectionString: cleanUrl, ssl: { rejectUnauthorized: false } });
await c.connect();
console.log('Conectado');

const WR = 'La marisquería se pide desde 500 g, en incrementos de 500 g; los filetes vienen empacados al vacío de 1 kg; y los pescados y ruedas se piden desde 1 kg, en incrementos de 500 g.';
const DS = 'Haz tu pedido el día anterior o el mismo día antes de las 9:00 a. m. Las rutas comienzan a salir aproximadamente a las 9:00 a. m. El delivery se realiza por zonas y no es un viaje directo o inmediato.';

await c.query(`ALTER TABLE restaurant_config ADD COLUMN IF NOT EXISTS weight_rules_note text`);
await c.query(`ALTER TABLE restaurant_config ADD COLUMN IF NOT EXISTS delivery_schedule_note text`);
await c.query(`ALTER TABLE restaurant_config ADD COLUMN IF NOT EXISTS delivery_cutoff_hour smallint`);
console.log('Columns added');

await c.query(`GRANT SELECT (weight_rules_note, delivery_schedule_note, delivery_cutoff_hour) ON restaurant_config TO anon`);
console.log('Grants applied');

await c.query(
  `UPDATE restaurant_config SET weight_rules_note=$1, delivery_schedule_note=$2, delivery_cutoff_hour=9 WHERE restaurant_id='6e931f64-6545-4772-9b19-504eef3d10fa'`,
  [WR, DS]
);

const r = await c.query(`SELECT delivery_cutoff_hour, length(weight_rules_note) as note_len FROM restaurant_config WHERE restaurant_id='6e931f64-6545-4772-9b19-504eef3d10fa'`);
console.log('TPE row:', r.rows[0]);
await c.end();
