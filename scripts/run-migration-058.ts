import * as fs from "fs"; import * as path from "path"; import pg from "pg";
const env = fs.existsSync(".env.local") ? fs.readFileSync(".env.local","utf-8") : "";
for (const l of env.split("\n")) { const m = l.match(/^([A-Z_][A-Z0-9_]*)=(.+)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g,""); }
const DB_URL = process.env.MESA_DATABASE_URL;
if (!DB_URL) { console.error("MESA_DATABASE_URL falta"); process.exit(1); }
const conn = DB_URL.replace(/^["']/, "").replace(/["']$/, "").replace(":6543/",":5432/").replace("sslmode=require","sslmode=no-verify");
const client = new pg.Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
async function main() {
  await client.connect();
  const { rows } = await client.query("SELECT version FROM supabase_migrations.schema_migrations WHERE version='20261220000058'");
  if (rows.length) { console.log("058 ya aplicada."); return; }
  const sql = fs.readFileSync(path.join(__dirname,"../supabase/migrations/20261220000058_plan_limits_v3.sql"),"utf-8");
  await client.query(sql);
  await client.query("INSERT INTO supabase_migrations.schema_migrations(version) VALUES('20261220000058')");
  console.log("✅ Migración 058 aplicada.");
  const { rows: fns } = await client.query("SELECT routine_name FROM information_schema.routines WHERE routine_name IN ('get_plan_usage','get_product_image_limit') ORDER BY routine_name");
  fns.forEach((f: {routine_name:string})=>console.log("  Función:", f.routine_name, "✓"));
}
main().catch(e=>{console.error(e.message);process.exit(1);}).finally(()=>client.end());
