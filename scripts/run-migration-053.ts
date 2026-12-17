/**
 * Aplica migración 053 (catalog_info_section en restaurant_config).
 * Uso: npx tsx scripts/run-migration-053.ts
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
    "SELECT version FROM supabase_migrations.schema_migrations WHERE version = '20261217000053'"
  );
  if (rows.length > 0) { console.log("Migración 053 ya aplicada."); return; }

  const sql = fs.readFileSync(
    path.join(__dirname, "../supabase/migrations/20261217000053_catalog_info_section.sql"), "utf-8"
  );
  await client.query(sql);
  await client.query(
    "INSERT INTO supabase_migrations.schema_migrations (version) VALUES ('20261217000053')"
  );
  console.log("✅ Migración 053 aplicada.");

  // Verify column and grant
  const { rows: colRows } = await client.query(
    "SELECT column_name FROM information_schema.columns " +
    "WHERE table_name='restaurant_config' AND column_name='catalog_info_section'"
  );
  console.log("  Columna catalog_info_section:", colRows.length > 0 ? "presente ✓" : "FALTA ✗");

  const { rows: grantRows } = await client.query(
    "SELECT grantee FROM information_schema.column_privileges " +
    "WHERE table_name='restaurant_config' AND column_name='catalog_info_section' " +
    "AND privilege_type='SELECT' AND grantee='anon'"
  );
  console.log("  GRANT SELECT anon:", grantRows.length > 0 ? "presente ✓" : "FALTA ✗");
}
main().catch(e => { console.error("Error:", e.message); process.exit(1); })
  .finally(() => client.end());
