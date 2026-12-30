import * as fs from "fs"; import * as path from "path"; import pg from "pg";
const env = fs.existsSync(".env.local") ? fs.readFileSync(".env.local","utf-8") : "";
for (const l of env.split("\n")) { const m = l.match(/^([A-Z_][A-Z0-9_]*)=(.+)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g,""); }
const DB_URL = process.env.MESA_DATABASE_URL;
if (!DB_URL) { console.error("MESA_DATABASE_URL falta"); process.exit(1); }
const conn = DB_URL.replace(/^["']/, "").replace(/["']$/, "").replace(":6543/",":5432/").replace("sslmode=require","sslmode=no-verify");
const client = new pg.Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
async function main() {
  await client.connect();
  const { rows } = await client.query("SELECT version FROM supabase_migrations.schema_migrations WHERE version='20261229000065'");
  if (rows.length) { console.log("065 ya aplicada."); return; }
  const sql = fs.readFileSync(path.join(__dirname,"../supabase/migrations/20261229000065_iva_notice_import_batches.sql"),"utf-8");
  await client.query(sql);
  await client.query("INSERT INTO supabase_migrations.schema_migrations(version) VALUES('20261229000065')");
  console.log("✅ Migración 065 aplicada.");
  const { rows: cols } = await client.query("SELECT column_name FROM information_schema.columns WHERE table_name='restaurant_config' AND column_name='iva_notice'");
  const { rows: tables } = await client.query("SELECT table_name FROM information_schema.tables WHERE table_name='catalog_import_batches'");
  console.log("  Columna iva_notice:", cols.length ? "✓" : "✗");
  console.log("  Tabla catalog_import_batches:", tables.length ? "✓" : "✗");
}
main().catch(e=>{console.error(e.message);process.exit(1);}).finally(()=>client.end());
