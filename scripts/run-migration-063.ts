import * as fs from "fs"; import * as path from "path"; import pg from "pg";
const env = fs.existsSync(".env.local") ? fs.readFileSync(".env.local","utf-8") : "";
for (const l of env.split("\n")) { const m = l.match(/^([A-Z_][A-Z0-9_]*)=(.+)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g,""); }
const DB_URL = process.env.MESA_DATABASE_URL;
if (!DB_URL) { console.error("MESA_DATABASE_URL falta"); process.exit(1); }
const conn = DB_URL.replace(/^["']/, "").replace(/["']$/, "").replace(":6543/",":5432/").replace("sslmode=require","sslmode=no-verify");
const client = new pg.Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
async function main() {
  await client.connect();
  const { rows } = await client.query("SELECT version FROM supabase_migrations.schema_migrations WHERE version='20261229000063'");
  if (rows.length) { console.log("063 ya aplicada."); return; }
  const sql = fs.readFileSync(path.join(__dirname,"../supabase/migrations/20261229000063_products_alt_price.sql"),"utf-8");
  await client.query(sql);
  await client.query("INSERT INTO supabase_migrations.schema_migrations(version) VALUES('20261229000063')");
  console.log("✅ Migración 063 aplicada.");
  const { rows: cols } = await client.query("SELECT column_name FROM information_schema.columns WHERE table_name='products' AND column_name IN ('alt_price_cents','alt_price_currency','price_original','alt_price_original') ORDER BY column_name");
  console.log("  Columnas:", cols.map((c: {column_name:string})=>c.column_name).join(', '), cols.length === 4 ? "✓" : "✗");
}
main().catch(e=>{console.error(e.message);process.exit(1);}).finally(()=>client.end());
