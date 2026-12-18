import * as fs from "fs"; import * as path from "path"; import pg from "pg";
const env = fs.existsSync(".env.local") ? fs.readFileSync(".env.local","utf-8") : "";
for (const l of env.split("\n")) { const m = l.match(/^([A-Z_][A-Z0-9_]*)=(.+)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g,""); }
const DB_URL = process.env.MESA_DATABASE_URL;
if (!DB_URL) { console.error("MESA_DATABASE_URL falta"); process.exit(1); }
const conn = DB_URL.replace(/^["']/, "").replace(/["']$/, "").replace(":6543/",":5432/").replace("sslmode=require","sslmode=no-verify");
const client = new pg.Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
async function main() {
  await client.connect();
  const { rows } = await client.query("SELECT version FROM supabase_migrations.schema_migrations WHERE version='20261220000057'");
  if (rows.length) { console.log("057 ya aplicada."); return; }
  const sql = fs.readFileSync(path.join(__dirname,"../supabase/migrations/20261220000057_new_plans_v2.sql"),"utf-8");
  await client.query(sql);
  await client.query("INSERT INTO supabase_migrations.schema_migrations(version) VALUES('20261220000057')");
  console.log("✅ Migración 057 aplicada.");
  const { rows: plans } = await client.query(`SELECT plan_code, name, price_cents, max_products, max_members, is_active, plan_visible_publicly, orders_included FROM plans WHERE is_test=false ORDER BY price_cents`);
  plans.forEach((p: Record<string,unknown>) => console.log(`  ${p.plan_code ?? '(sin código)'} ${p.name} $${Number(p.price_cents)/100} prod:${p.max_products} active:${p.is_active} public:${p.plan_visible_publicly} orders:${p.orders_included}`));
}
main().catch(e=>{console.error(e.message);process.exit(1);}).finally(()=>client.end());
