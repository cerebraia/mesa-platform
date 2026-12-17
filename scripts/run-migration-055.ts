/**
 * Aplica migración 055 (catalog_import_refs).
 * Uso: npx tsx scripts/run-migration-055.ts
 */
import * as fs from "fs";
import * as path from "path";
import pg from "pg";

const env = fs.existsSync(".env.local") ? fs.readFileSync(".env.local", "utf-8") : "";
for (const l of env.split("\n")) {
  const m = l.match(/^([A-Z_][A-Z0-9_]*)=(.+)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const DB_URL = process.env.MESA_DATABASE_URL;
if (!DB_URL) { console.error("MESA_DATABASE_URL falta en .env.local"); process.exit(1); }

const connString = DB_URL.replace(/^["']/, "").replace(/["']$/, "")
  .replace(":6543/", ":5432/").replace("sslmode=require", "sslmode=no-verify");

const client = new pg.Client({ connectionString: connString, ssl: { rejectUnauthorized: false } });

async function main() {
  await client.connect();
  const { rows } = await client.query(
    "SELECT version FROM supabase_migrations.schema_migrations WHERE version = '20261219000055'"
  );
  if (rows.length > 0) { console.log("Migración 055 ya aplicada."); return; }

  const sql = fs.readFileSync(
    path.join(__dirname, "../supabase/migrations/20261219000055_catalog_import_refs.sql"), "utf-8"
  );
  await client.query(sql);
  await client.query(
    "INSERT INTO supabase_migrations.schema_migrations (version) VALUES ('20261219000055')"
  );
  console.log("✅ Migración 055 aplicada.");

  const { rows: t } = await client.query(
    "SELECT table_name FROM information_schema.tables WHERE table_name='catalog_import_refs'"
  );
  console.log("  Tabla catalog_import_refs:", t.length > 0 ? "presente ✓" : "FALTA ✗");

  const { rows: u } = await client.query(
    "SELECT conname FROM pg_constraint WHERE conname='catalog_import_refs_unique_ref'"
  );
  console.log("  Constraint unique_ref:", u.length > 0 ? "presente ✓" : "FALTA ✗");
}
main().catch(e => { console.error(e.message); process.exit(1); }).finally(() => client.end());
